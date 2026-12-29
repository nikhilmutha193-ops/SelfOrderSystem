import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import AuditLog from "../src/models/AuditLog";
import SignInCode from "../src/models/SignInCode";
import { api, bearer, createWorld, loginAdmin, type World } from "./fixtures";

let world: World;
let owner: string;

beforeAll(async () => {
  world = await createWorld();
  owner = await loginAdmin();
});

// The sign-in pages are limited to 20 failed tries per address, so each test comes from its own address.
let client = 0;
beforeEach(() => {
  client += 1;
});
afterEach(() => {
  delete process.env.OTP_DISABLED;
});
const from = () => `10.7.${Math.floor(client / 250)}.${client % 250}`;

const create = (body: object) => api().post("/api/admins").set(bearer(owner)).send(body);
const signIn = (username: string, password: string, area = "admin") =>
  api().post("/api/auth/admin/login").set("X-Forwarded-For", from()).send({ username, password, area });
const secondStep = (challenge: string, code: string) =>
  api().post("/api/auth/admin/otp").set("X-Forwarded-For", from()).send({ challenge, code });
const codeLogin = (code: string, area: string, extra: object = {}) =>
  api().post("/api/auth/otp/login").set("X-Forwarded-For", from()).send({ code, area, ...extra });

const allow = (token: string, kind: "admin" | "chef", id: string, enabled = true) =>
  api().put(`/api/otp/users/${kind}/${id}/enabled`).set(bearer(token)).send({ enabled, ...(enabled ? { mobile: "9876543210" } : {}) });
const issue = (token: string, kind: "admin" | "chef", id: string, body: object = {}) =>
  api().post(`/api/otp/users/${kind}/${id}/codes`).set(bearer(token)).send(body);

async function makeAdmin(username: string, extra: object = {}) {
  const made = await create({ username, password: "Passw0rd!1", ...extra });
  expect(made.status).toBe(201);
  return made.body.id as string;
}

/** The characters of a code as the sign-in pages send them (any case, a dash in the middle). */
const typed = (code: string) => `${code.slice(0, 3).toLowerCase()}-${code.slice(3)}`;

async function audit(action: string) {
  return AuditLog.find({ restaurantId: world.restaurantId, action }).sort({ createdAt: 1 });
}

describe("allowing sign-in codes", () => {
  it("is off for every login until an authoriser turns it on, and sign-in is unchanged", async () => {
    const id = await makeAdmin("plain1");
    const list = await api().get("/api/otp/users").set(bearer(owner));
    expect(list.status).toBe(200);
    const row = list.body.users.find((u: { id: string }) => u.id === id);
    expect(row).toMatchObject({ kind: "admin", enabled: false, mode: "two-step", authorizedByName: "" });
    expect(list.body.maxActiveCodes).toBe(10);

    const res = await signIn("plain1", "Passw0rd!1");
    expect(res.status).toBe(200);
    expect(res.body.token).toBeTruthy();
    expect(res.body.otpRequired).toBeUndefined();
  });

  it("lists chefs and other logins with the way a code works for them", async () => {
    const cashier = await makeAdmin("cashmode", { loginArea: "cashier", permissions: { pos: "edit" } });
    const list = await api().get("/api/otp/users").set(bearer(owner));
    expect(list.body.users.find((u: { id: string }) => u.id === cashier).mode).toBe("code-login");
    const chef = list.body.users.find((u: { kind: string }) => u.kind === "chef");
    expect(chef).toMatchObject({ username: "chef1", mode: "code-login", area: "chef" });
  });

  it("records who authorised it, and only for someone with Admin Users access", async () => {
    const id = await makeAdmin("auth1");
    const noAccess = await signIn("manager", "Manager@123");
    expect(noAccess.status).toBe(200);
    expect((await allow(noAccess.body.token, "admin", id)).status).toBe(403);

    const on = await allow(owner, "admin", id);
    expect(on.status).toBe(200);
    expect(on.body.user).toMatchObject({ enabled: true, authorizedByName: "owner" });
    expect(on.body.user.authorizedAt).toBeTruthy();
    expect(on.body.codes).toEqual([]);

    const entries = await audit("auth.otp.enable");
    expect(entries.some((e) => e.summary.includes("auth1"))).toBe(true);
    expect(entries.at(-1)!.actorName).toBe("owner");
  });

  it("keeps the owner's codes for the owner: another authoriser gets 403", async () => {
    await makeAdmin("boss2", { permissions: { admins: "edit" } });
    const boss = (await signIn("boss2", "Passw0rd!1")).body.token;
    const ownerRow = (await api().get("/api/otp/users").set(bearer(boss))).body.users.find(
      (u: { isOwner: boolean }) => u.isOwner
    );
    expect(ownerRow.canManage).toBe(false);
    expect((await allow(boss, "admin", ownerRow.id)).status).toBe(403);
    expect((await issue(boss, "admin", ownerRow.id)).status).toBe(403);
    expect((await api().get(`/api/otp/users/admin/${ownerRow.id}/codes`).set(bearer(boss))).status).toBe(403);
  });

  it("refuses to issue codes until they are allowed, and validates the input", async () => {
    const id = await makeAdmin("notyet");
    const early = await issue(owner, "admin", id);
    expect(early.status).toBe(409);
    expect(early.body.message).toContain("Turn them on first");

    await allow(owner, "admin", id);
    expect((await issue(owner, "admin", id, { validMinutes: 1 })).status).toBe(400);
    expect((await issue(owner, "admin", id, { validMinutes: 99999 })).status).toBe(400);
    expect((await issue(owner, "admin", id, { count: 11 })).status).toBe(400);
    expect((await issue(owner, "admin", "not-an-id")).status).toBe(400);
    expect((await issue(owner, "admin", "64b64b64b64b64b64b64b64b")).status).toBe(404);
  });

  it("holds at most 10 unused codes per login", async () => {
    const id = await makeAdmin("many");
    await allow(owner, "admin", id);
    const ten = await issue(owner, "admin", id, { count: 10 });
    expect(ten.status).toBe(201);
    expect(ten.body.codes).toHaveLength(10);
    expect(new Set(ten.body.codes.map((c: { code: string }) => c.code)).size).toBe(10);
    const more = await issue(owner, "admin", id);
    expect(more.status).toBe(409);
    expect(more.body.message).toContain("at most 10");
  });
});

describe("second step for the admin portal", () => {
  it("asks for the code after the password, and signs in only with it", async () => {
    const id = await makeAdmin("two1");
    await allow(owner, "admin", id);
    const code = (await issue(owner, "admin", id)).body.codes[0];
    expect(code.code).toMatch(/^[A-HJ-NP-Z2-9]{6}$/);
    expect(code.display).toBe(`${code.code.slice(0, 3)}-${code.code.slice(3)}`);

    const step1 = await signIn("two1", "Passw0rd!1");
    expect(step1.status).toBe(200);
    expect(step1.body.otpRequired).toBe(true);
    expect(step1.body.token).toBeUndefined();
    expect(step1.body.challenge).toBeTruthy();

    const wrong = await secondStep(step1.body.challenge, "AAAAAA");
    expect(wrong.status).toBe(401);
    expect(wrong.body.token).toBeUndefined();

    const ok = await secondStep(step1.body.challenge, typed(code.code));
    expect(ok.status).toBe(200);
    expect(ok.body.token).toBeTruthy();
    expect(ok.body.admin.username).toBe("two1");

    // The session works.
    const me = await api().get("/api/auth/admin/me").set(bearer(ok.body.token));
    expect(me.status).toBe(200);

    // Single use.
    const again = await signIn("two1", "Passw0rd!1");
    const reuse = await secondStep(again.body.challenge, code.code);
    expect(reuse.status).toBe(401);
  });

  it("does not give a wrong password a challenge", async () => {
    const id = await makeAdmin("two2");
    await allow(owner, "admin", id);
    const res = await signIn("two2", "wrong-password");
    expect(res.status).toBe(401);
    expect(res.body.challenge).toBeUndefined();
  });

  it("never accepts another login's code, and every code is different", async () => {
    const a = await makeAdmin("two3a");
    const b = await makeAdmin("two3b");
    await allow(owner, "admin", a);
    await allow(owner, "admin", b);
    const codeA = (await issue(owner, "admin", a)).body.codes[0].code;
    const codeB = (await issue(owner, "admin", b)).body.codes[0].code;
    expect(codeA).not.toBe(codeB);

    const stepA = await signIn("two3a", "Passw0rd!1");
    expect((await secondStep(stepA.body.challenge, codeB)).status).toBe(401);
    expect((await secondStep(stepA.body.challenge, codeA)).status).toBe(200);
    // B's code was not used up by A's wrong try.
    const stepB = await signIn("two3b", "Passw0rd!1");
    expect((await secondStep(stepB.body.challenge, codeB)).status).toBe(200);
  });

  it("ends the pending step after five wrong codes", async () => {
    const id = await makeAdmin("two4");
    await allow(owner, "admin", id);
    const code = (await issue(owner, "admin", id)).body.codes[0].code;
    const step = await signIn("two4", "Passw0rd!1");
    for (let i = 0; i < 5; i++) expect((await secondStep(step.body.challenge, "AAAAAA")).status).toBe(401);
    const locked = await secondStep(step.body.challenge, code);
    expect(locked.status).toBe(401);
    expect(locked.body.message).toContain("Too many wrong codes");
    // Starting again with the password works, and the code was not used up.
    const fresh = await signIn("two4", "Passw0rd!1");
    expect((await secondStep(fresh.body.challenge, code)).status).toBe(200);
  });

  it("rejects an expired or a revoked code", async () => {
    const id = await makeAdmin("two5");
    await allow(owner, "admin", id);
    const expired = (await issue(owner, "admin", id)).body.codes[0];
    await SignInCode.updateOne({ _id: expired.id }, { expiresAt: new Date(Date.now() - 1000) });
    const revoked = (await issue(owner, "admin", id)).body.codes[0];
    const rev = await api().delete(`/api/otp/codes/${revoked.id}`).set(bearer(owner));
    expect(rev.status).toBe(200);
    expect((await api().delete(`/api/otp/codes/${revoked.id}`).set(bearer(owner))).status).toBe(409);

    const step = await signIn("two5", "Passw0rd!1");
    expect((await secondStep(step.body.challenge, expired.code)).status).toBe(401);
    expect((await secondStep(step.body.challenge, revoked.code)).status).toBe(401);
  });

  it("does not turn a challenge made for the admin pages into a session on its own", async () => {
    const res = await secondStep("not-a-token", "AAAAAA");
    expect(res.status).toBe(401);
    expect(
      (await api().post("/api/auth/admin/otp").set("X-Forwarded-For", from()).send({ code: "AAAAAA" })).status
    ).toBe(400);
  });

  it("stops asking when the login is switched off, and revokes what was left", async () => {
    const id = await makeAdmin("two6");
    await allow(owner, "admin", id);
    const code = (await issue(owner, "admin", id)).body.codes[0].code;
    const off = await allow(owner, "admin", id, false);
    expect(off.body.user).toMatchObject({ enabled: false, authorizedByName: "", activeCodes: 0 });
    const res = await signIn("two6", "Passw0rd!1");
    expect(res.body.token).toBeTruthy();
    // Turning it on again does not bring the old code back.
    await allow(owner, "admin", id);
    const step = await signIn("two6", "Passw0rd!1");
    expect(step.body.otpRequired).toBe(true);
    expect((await secondStep(step.body.challenge, code)).status).toBe(401);
  });

  it("is skipped on a server with OTP_DISABLED set", async () => {
    const id = await makeAdmin("two7");
    await allow(owner, "admin", id);
    process.env.OTP_DISABLED = "1";
    const res = await signIn("two7", "Passw0rd!1");
    expect(res.status).toBe(200);
    expect(res.body.token).toBeTruthy();
    const list = await api().get("/api/otp/users").set(bearer(owner));
    expect(list.body.serverSwitchedOff).toBe(true);
  });

  it("gives the owner a first code when they turn it on for themselves", async () => {
    const ownerRow = (await api().get("/api/otp/users").set(bearer(owner))).body.users.find(
      (u: { isOwner: boolean }) => u.isOwner
    );
    const on = await allow(owner, "admin", ownerRow.id);
    expect(on.status).toBe(200);
    expect(on.body.codes).toHaveLength(1);
    expect(on.body.user.you).toBe(true);

    const step = await signIn("owner", "Owner@123");
    expect(step.body.otpRequired).toBe(true);
    const ok = await secondStep(step.body.challenge, on.body.codes[0].code);
    expect(ok.status).toBe(200);
    owner = ok.body.token;

    const issued = await audit("auth.otp.issue");
    expect(issued.at(-1)!.summary).toContain("themselves");

    // Put the owner back to a plain password sign-in for the rest of the file.
    expect((await allow(owner, "admin", ownerRow.id, false)).status).toBe(200);
    owner = await loginAdmin();
  });

  it("checks the sign-in page again at the second step", async () => {
    const id = await makeAdmin("two8", { permissions: { orders: "edit" } });
    await allow(owner, "admin", id);
    const code = (await issue(owner, "admin", id)).body.codes[0].code;
    const step = await signIn("two8", "Passw0rd!1");
    // Moved to the captain page in the meantime: the admin sign-in is no longer allowed.
    const moved = await api()
      .put(`/api/admins/${id}/permissions`)
      .set(bearer(owner))
      .send({ loginArea: "captain", permissions: { captain: "edit" } });
    expect(moved.status).toBe(200);
    const res = await secondStep(step.body.challenge, code);
    expect(res.status).toBe(403);
  });
});

describe("signing in with a code instead of the password", () => {
  it("signs a cashier, captain and inventory login in with a code, once", async () => {
    const cashier = await makeAdmin("cash9", { loginArea: "cashier", permissions: { pos: "edit", orders: "edit" } });
    const captain = await makeAdmin("cap9", { loginArea: "captain", permissions: { captain: "edit" } });
    const store = await makeAdmin("store9", { loginArea: "inventory", permissions: { inventory: "edit" } });

    const codes: Record<string, string> = {};
    for (const [name, id] of [
      ["cash9", cashier],
      ["cap9", captain],
      ["store9", store],
    ]) {
      expect((await allow(owner, "admin", id)).status).toBe(200);
      const made = await issue(owner, "admin", id);
      expect(made.body.validMinutes).toBe(60);
      codes[name] = made.body.codes[0].code;
    }
    expect(new Set(Object.values(codes)).size).toBe(3);

    const a = await codeLogin(typed(codes.cash9), "cashier");
    expect(a.status).toBe(200);
    expect(a.body.admin.username).toBe("cash9");
    expect((await api().get("/api/auth/admin/me").set(bearer(a.body.token))).status).toBe(200);
    expect((await codeLogin(codes.cap9, "captain")).body.admin.username).toBe("cap9");
    expect((await codeLogin(codes.store9, "inventory")).body.admin.username).toBe("store9");

    // Used up.
    const reuse = await codeLogin(codes.cash9, "cashier");
    expect(reuse.status).toBe(401);
    // The password still works.
    expect((await signIn("cash9", "Passw0rd!1", "cashier")).status).toBe(200);
  });

  it("does not use a code up when it is typed on the wrong page", async () => {
    const id = await makeAdmin("cash10", { loginArea: "cashier", permissions: { pos: "edit" } });
    await allow(owner, "admin", id);
    const code = (await issue(owner, "admin", id)).body.codes[0].code;
    const wrong = await codeLogin(code, "captain");
    expect(wrong.status).toBe(403);
    expect(wrong.body.message).toContain("Cashier");
    expect((await codeLogin(code, "cashier")).status).toBe(200);
  });

  it("refuses unknown, expired and malformed codes, and the admin page", async () => {
    const id = await makeAdmin("cash11", { loginArea: "cashier", permissions: { pos: "edit" } });
    await allow(owner, "admin", id);
    const code = (await issue(owner, "admin", id)).body.codes[0];
    await SignInCode.updateOne({ _id: code.id }, { expiresAt: new Date(Date.now() - 1000) });
    expect((await codeLogin(code.code, "cashier")).status).toBe(401);
    expect((await codeLogin("ZZZZZZ", "cashier")).status).toBe(401);
    expect((await codeLogin("abc", "cashier")).status).toBe(401);
    expect((await codeLogin(code.code, "admin")).status).toBe(400);
    expect((await codeLogin(code.code, "nope")).status).toBe(400);
    expect(
      (await api().post("/api/auth/otp/login").set("X-Forwarded-For", from()).send({ code: code.code })).status
    ).toBe(400);
  });

  it("does not let a code made for the second step sign anyone in alone", async () => {
    const id = await makeAdmin("two11");
    await allow(owner, "admin", id);
    const code = (await issue(owner, "admin", id)).body.codes[0].code;
    for (const area of ["cashier", "captain", "inventory", "chef"]) {
      expect((await codeLogin(code, area)).status).toBe(401);
    }
  });

  it("stops working when the login is switched off or removed", async () => {
    const off = await makeAdmin("cash12", { loginArea: "cashier", permissions: { pos: "edit" } });
    await allow(owner, "admin", off);
    const code = (await issue(owner, "admin", off)).body.codes[0].code;
    await allow(owner, "admin", off, false);
    expect((await codeLogin(code, "cashier")).status).toBe(401);

    const gone = await makeAdmin("cash13", { loginArea: "cashier", permissions: { pos: "edit" } });
    await allow(owner, "admin", gone);
    const code2 = (await issue(owner, "admin", gone)).body.codes[0].code;
    expect((await api().delete(`/api/admins/${gone}`).set(bearer(owner))).status).toBe(200);
    expect(await SignInCode.countDocuments({ targetId: gone })).toBe(0);
    expect((await codeLogin(code2, "cashier")).status).toBe(401);
  });

  it("is refused while the emergency switch is on", async () => {
    const id = await makeAdmin("cash14", { loginArea: "cashier", permissions: { pos: "edit" } });
    await allow(owner, "admin", id);
    const code = (await issue(owner, "admin", id)).body.codes[0].code;
    process.env.OTP_DISABLED = "1";
    expect((await codeLogin(code, "cashier")).status).toBe(403);
    delete process.env.OTP_DISABLED;
    expect((await codeLogin(code, "cashier")).status).toBe(200);
  });

  it("signs a chef in with a code on the kitchen page only", async () => {
    const chef = (await api().get("/api/otp/users").set(bearer(owner))).body.users.find(
      (u: { kind: string }) => u.kind === "chef"
    );
    expect((await allow(owner, "chef", chef.id)).status).toBe(200);
    const code = (await issue(owner, "chef", chef.id, { validMinutes: 30 })).body.codes[0].code;

    expect((await codeLogin(code, "cashier")).status).toBe(403);
    const ok = await codeLogin(code, "chef", { keepSignedIn: true });
    expect(ok.status).toBe(200);
    expect(ok.body.chef.username).toBe("chef1");
    // The chef token works on the kitchen queue.
    expect((await api().get("/api/orders/kot/queue").set(bearer(ok.body.token))).status).toBe(200);
    expect((await codeLogin(code, "chef")).status).toBe(401);
    // The password keeps working.
    expect(
      (await api().post("/api/auth/chef/login").set("X-Forwarded-For", from()).send({ username: "chef1", password: "Chef@123" }))
        .status
    ).toBe(200);
  });

  it("makes the code of every login different", async () => {
    const ids = [] as string[];
    for (const n of ["u1", "u2", "u3", "u4", "u5"]) {
      const id = await makeAdmin(`dist${n}`, { loginArea: "cashier", permissions: { pos: "edit" } });
      await allow(owner, "admin", id);
      ids.push(id);
    }
    const all: string[] = [];
    for (const id of ids) {
      const made = await issue(owner, "admin", id, { count: 5 });
      for (const c of made.body.codes) all.push(c.code);
    }
    expect(new Set(all).size).toBe(all.length);
  });
});

describe("the audit log names who authorised a code", () => {
  it("records enabling, issuing, using and a wrong code, with the issuer's name", async () => {
    await makeAdmin("issuer1", { permissions: { admins: "edit" } });
    const issuerToken = (await signIn("issuer1", "Passw0rd!1")).body.token;

    const cashier = await makeAdmin("auditcash", { loginArea: "cashier", permissions: { pos: "edit" } });
    expect((await allow(issuerToken, "admin", cashier)).status).toBe(200);
    const code = (await issue(issuerToken, "admin", cashier)).body.codes[0].code;
    expect((await codeLogin(code, "cashier")).status).toBe(200);

    const used = await audit("auth.otp.login");
    const line = used.find((e) => e.summary.startsWith("auditcash "));
    expect(line).toBeTruthy();
    expect(line!.summary).toContain("issued by issuer1");
    expect(line!.actorName).toBe("auditcash");

    const issued = (await audit("auth.otp.issue")).find((e) => e.summary.includes("auditcash"));
    expect(issued!.actorName).toBe("issuer1");
    expect(issued!.summary).toContain("signing in without the password");
    const enabled = (await audit("auth.otp.enable")).find((e) => e.summary.includes("auditcash"));
    expect(enabled!.actorName).toBe("issuer1");

    // The second step too, and a wrong code.
    const adminId = await makeAdmin("audittwo");
    await allow(owner, "admin", adminId);
    const second = (await issue(owner, "admin", adminId)).body.codes[0].code;
    const step = await signIn("audittwo", "Passw0rd!1");
    await secondStep(step.body.challenge, "AAAAAA");
    await secondStep(step.body.challenge, second);
    const failed = (await audit("auth.otp.failed")).find((e) => e.summary.startsWith("audittwo "));
    expect(failed).toBeTruthy();
    const two = (await audit("auth.otp.twostep")).find((e) => e.summary.startsWith("audittwo "));
    expect(two!.summary).toContain("issued by owner");
  });

  it("shows up in the audit log page", async () => {
    const res = await api().get("/api/audit?action=auth.otp.login").set(bearer(owner));
    expect(res.status).toBe(200);
    expect(res.body.entries.length).toBeGreaterThan(0);
    expect(res.body.entries[0].summary).toContain("issued by");
  });

  it("lists the codes made for a login without the codes themselves", async () => {
    const id = await makeAdmin("history1", { loginArea: "cashier", permissions: { pos: "edit" } });
    await allow(owner, "admin", id);
    const made = await issue(owner, "admin", id);
    const list = await api().get(`/api/otp/users/admin/${id}/codes`).set(bearer(owner));
    expect(list.status).toBe(200);
    expect(list.body.codes).toHaveLength(1);
    expect(list.body.codes[0]).toMatchObject({ issuedByName: "owner", status: "active", purpose: "login" });
    expect(JSON.stringify(list.body)).not.toContain(made.body.codes[0].code);
    const stored = await SignInCode.findOne({ targetId: id });
    expect(stored!.codeHash).not.toContain(made.body.codes[0].code);
  });
});
