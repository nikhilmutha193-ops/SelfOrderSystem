import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import Admin from "../src/models/Admin";
import AuditLog from "../src/models/AuditLog";
import SignInCode from "../src/models/SignInCode";
import { checkSend, noteSend, resetOtpGuards } from "../src/utils/otp";
import { api, bearer, createWorld, loginAdmin, type World } from "./fixtures";

const sms = vi.hoisted(() => ({
  sent: [] as { phone: string; message: string }[],
  works: true,
  /** Phones (12 digits) that the sender refuses, while the others still work. */
  failPhones: [] as string[],
  /** WhatsApp is set up on this pretend server (the template id is set); its messages are kept apart from the texts. */
  whatsapp: false,
  whatsappWorks: true,
  whatsappFailPhones: [] as string[],
  whatsappSent: [] as { phone: string; code: string; minutes: number }[],
}));
vi.mock("../src/utils/sms", () => {
  const text = async (phone: string, message: string) => {
    if (!sms.works || sms.failPhones.includes(phone)) return false;
    sms.sent.push({ phone, message });
    return true;
  };
  return {
    smsKeys: async () => ({
      apiKey: process.env.FAST2SMS_API_KEY ?? "",
      otpId: "",
      source: process.env.FAST2SMS_API_KEY ? "env" : "none",
      otpIdSource: "none",
    }),
    checkFast2smsKey: async () => ({ ok: true, rejected: false, detail: "" }),
    clearSmsKeyCache: () => undefined,
    sendSms: text,
    trySendSms: async (phone: string, message: string) => {
      const ok = await text(phone, message);
      return { ok, detail: ok ? "" : "Before using this API you need to complete website verification", requestId: ok ? "req-77" : undefined };
    },
    whatsappOtpConfigured: () => sms.whatsapp,
    sendWhatsappOtp: async (phone: string, code: string, minutes: number) => {
      if (!sms.whatsappWorks || sms.whatsappFailPhones.includes(phone)) return { ok: false, detail: "Invalid OTP ID" };
      sms.whatsappSent.push({ phone, code, minutes });
      return { ok: true, detail: "" };
    },
  };
});

let world: World;
let owner: string;
const REDIRECT = "https://mcp.example.com/callback";

beforeAll(async () => {
  world = await createWorld();
  owner = await loginAdmin();
  process.env.OAUTH_ALLOWED_REDIRECT_URIS = REDIRECT;
});

let n = 0;
beforeEach(() => {
  sms.sent.length = 0;
  sms.works = true;
  sms.failPhones = [];
  sms.whatsapp = false;
  sms.whatsappWorks = true;
  sms.whatsappFailPhones = [];
  sms.whatsappSent.length = 0;
  resetOtpGuards();
});
afterEach(() => {
  delete process.env.OTP_DISABLED;
  delete process.env.FAST2SMS_API_KEY;
});
const from = () => `10.8.${Math.floor(++n / 250)}.${n % 250}`;
const signIn = (username: string, password: string, area = "admin") =>
  api().post("/api/auth/admin/login").set("X-Forwarded-For", from()).send({ username, password, area });
const secondStep = (challenge: string, code: string) =>
  api().post("/api/auth/admin/otp").set("X-Forwarded-For", from()).send({ challenge, code });
const resend = (challenge: string) =>
  api().post("/api/auth/admin/otp/resend").set("X-Forwarded-For", from()).send({ challenge });
const request = (username: string, area: string) =>
  api().post("/api/auth/otp/request").set("X-Forwarded-For", from()).send({ username, area });
const codeLogin = (code: string, area: string) =>
  api().post("/api/auth/otp/login").set("X-Forwarded-For", from()).send({ code, area });

async function makeAdmin(username: string, extra: object = {}) {
  const made = await api()
    .post("/api/admins")
    .set(bearer(owner))
    .send({ username, password: "Passw0rd!1", ...extra });
  expect(made.status).toBe(201);
  return made.body.id as string;
}
const allow = (id: string, mobile?: string, kind = "admin", token = owner, name?: string) =>
  api()
    .put(`/api/otp/users/${kind}/${id}/enabled`)
    .set(bearer(token))
    .send({ enabled: true, ...(mobile !== undefined ? { mobile } : {}), ...(name ? { name } : {}) });
const addNumber = (id: string, mobile: string, name = "", kind = "admin", token = owner) =>
  api().post(`/api/otp/users/${kind}/${id}/mobiles`).set(bearer(token)).send({ mobile, ...(name ? { name } : {}) });
const removeNumber = (id: string, contactId: string, kind = "admin", token = owner) =>
  api().delete(`/api/otp/users/${kind}/${id}/mobiles/${contactId}`).set(bearer(token));
/** The code in a text message, typed the way it is read out. */
const codeIn = (message: string) => message.match(/^([A-Z0-9]{3}-[A-Z0-9]{3}) is your sign-in code/)![1];

/** The code in the last text message, typed the way it is read out. */
function lastCode(): string {
  const text = sms.sent[sms.sent.length - 1]?.message ?? "";
  const match = text.match(/^([A-Z0-9]{3}-[A-Z0-9]{3}) is your sign-in code/);
  expect(match, `message: ${text}`).toBeTruthy();
  return match![1];
}
const audit = (action: string) => AuditLog.find({ restaurantId: world.restaurantId, action }).sort({ createdAt: 1 });

describe("the mobile numbers a code is texted to", () => {
  it("is given while allowing codes, kept normalised and shown hidden", async () => {
    const id = await makeAdmin("mob1", { loginArea: "cashier", permissions: { pos: "edit" } });
    expect((await allow(id, "12345")).status).toBe(400);
    const on = await allow(id, "98765 43210");
    expect(on.status).toBe(200);
    expect(on.body.user).toMatchObject({ enabled: true, contacts: [{ mobile: "******3210", name: "", addedByName: "owner" }] });
    const list = await api().get("/api/otp/users").set(bearer(owner));
    expect(list.body.smsConfigured).toBe(false);
    expect(JSON.stringify(list.body)).not.toContain("9876543210");
    process.env.FAST2SMS_API_KEY = "key";
    expect((await api().get("/api/otp/users").set(bearer(owner))).body.smsConfigured).toBe(true);
    expect((await audit("auth.otp.enable")).some((e) => e.summary.includes("texted to ******3210"))).toBe(true);
  });

  it("can be added to and removed later, and each number remembers who added it", async () => {
    await makeAdmin("boss3", { permissions: { admins: "edit" } });
    const boss = (await signIn("boss3", "Passw0rd!1")).body.token;
    const id = await makeAdmin("mob2", { loginArea: "captain", permissions: { captain: "edit" } });
    await allow(id, "9876543210");
    const added = await addNumber(id, "9123456780", "Boss phone", "admin", boss);
    expect(added.status).toBe(201);
    expect(added.body.user.contacts).toMatchObject([
      { mobile: "******3210", addedByName: "owner" },
      { mobile: "******6780", name: "Boss phone", addedByName: "boss3" },
    ]);
    expect((await audit("auth.otp.mobile")).at(-1)!.actorName).toBe("boss3");
    expect((await audit("auth.otp.mobile")).at(-1)!.summary).toContain("******6780 (Boss phone)");
    expect(JSON.stringify(added.body)).not.toContain("9123456780");

    expect((await addNumber(id, "91234 56780")).status).toBe(409);
    expect((await addNumber(id, "abc")).status).toBe(400);
    expect((await addNumber(id, "")).status).toBe(400);

    const [first] = added.body.user.contacts as { id: string }[];
    const removed = await removeNumber(id, first.id, "admin", boss);
    expect(removed.status).toBe(200);
    expect(removed.body.user.contacts).toHaveLength(1);
    expect((await removeNumber(id, first.id)).status).toBe(404);
    const last = removed.body.user.contacts[0].id as string;
    // A code the authoriser handed over is still unused when the last number goes.
    expect((await api().post(`/api/otp/users/admin/${id}/codes`).set(bearer(owner)).send({})).status).toBe(201);
    const gone = await removeNumber(id, last);
    // Codes need a number: the last one going switches them off and revokes what was unused.
    expect(gone.body.user).toMatchObject({ contacts: [], enabled: false, needsNumber: false, activeCodes: 0 });
    expect((await audit("auth.otp.mobile")).at(-1)!.summary).toContain("that was the last number, so sign-in codes are switched off");
    expect((await api().post(`/api/otp/users/admin/${id}/codes`).set(bearer(owner)).send({})).status).toBe(409);
  });

  it("holds at most five numbers for one login", async () => {
    const id = await makeAdmin("mob5");
    await allow(id);
    for (let i = 0; i < 5; i++) expect((await addNumber(id, `98765432${10 + i}`)).status).toBe(201);
    const sixth = await addNumber(id, "9876543299");
    expect(sixth.status).toBe(409);
    expect(sixth.body.message).toContain("5 mobile numbers");
    expect((await api().get("/api/otp/users").set(bearer(owner))).body.maxMobiles).toBe(5);
  });

  it("is the owner's to manage for the owner's own login", async () => {
    await makeAdmin("boss4", { permissions: { admins: "edit" } });
    const boss = (await signIn("boss4", "Passw0rd!1")).body.token;
    const ownerRow = (await api().get("/api/otp/users").set(bearer(owner))).body.users.find(
      (u: { isOwner: boolean }) => u.isOwner
    );
    expect((await addNumber(ownerRow.id, "9876543210", "", "admin", boss)).status).toBe(403);
    const mine = await addNumber(ownerRow.id, "9876500011", "Owner phone");
    expect(mine.status).toBe(201);
    expect((await removeNumber(ownerRow.id, mine.body.user.contacts.at(-1).id, "admin", boss)).status).toBe(403);
    await removeNumber(ownerRow.id, mine.body.user.contacts.at(-1).id);
  });
});

describe("the second step with a texted code", () => {
  it("texts the code right after the password and accepts it once", async () => {
    const id = await makeAdmin("txt1");
    await allow(id, "9876543210");
    const step = await signIn("txt1", "Passw0rd!1");
    expect(step.body).toMatchObject({ otpRequired: true, canText: true, smsSent: true, sentTo: "******3210" });
    expect(sms.sent).toHaveLength(1);
    expect(sms.sent[0].phone).toBe("919876543210");
    expect(sms.sent[0].message).toContain("expires in 10 minutes");
    const code = lastCode();

    expect((await secondStep(step.body.challenge, "AAAAAA")).status).toBe(401);
    const ok = await secondStep(step.body.challenge, code.toLowerCase());
    expect(ok.status).toBe(200);
    expect(ok.body.token).toBeTruthy();
    const again = await signIn("txt1", "Passw0rd!1");
    resetOtpGuards();
    expect((await secondStep(again.body.challenge, code)).status).toBe(401);

    const sent = (await audit("auth.otp.sms")).find((e) => e.summary.includes("txt1"));
    expect(sent!.summary).toContain("texted to ******3210");
    expect(sent!.summary).toContain("mobile authorised by owner");
    const used = (await audit("auth.otp.twostep")).find((e) => e.summary.startsWith("txt1 "));
    expect(used!.summary).toContain("code texted to ******3210");
    expect(used!.summary).toContain("mobile authorised by owner");
    const stored = await SignInCode.findOne({ targetId: id, channel: "sms" });
    expect(stored!.issuedByName).toBe("owner");
    expect(stored!.codeHash).not.toContain(code.replace("-", ""));
  });

  it("texts a new code on request, and only the newest works; asking again at once is held", async () => {
    const id = await makeAdmin("txt2");
    await allow(id, "9876543210");
    const step = await signIn("txt2", "Passw0rd!1");
    const first = lastCode();

    const tooSoon = await resend(step.body.challenge);
    expect(tooSoon.status).toBe(429);
    expect(tooSoon.body.message).toContain("Please wait");
    expect(sms.sent).toHaveLength(1);

    resetOtpGuards();
    const again = await resend(step.body.challenge);
    expect(again.status).toBe(200);
    expect(again.body).toMatchObject({ sent: true, sentTo: "******3210" });
    const second = lastCode();
    expect(second).not.toBe(first);
    expect((await secondStep(step.body.challenge, first)).status).toBe(401);
    expect((await secondStep(step.body.challenge, second)).status).toBe(200);
  });

  it("has no codes at all for a login with no mobile number: it cannot be switched on, and the password alone signs in", async () => {
    const none = await makeAdmin("txt3");
    const refused = await allow(none);
    expect(refused.status).toBe(400);
    expect(refused.body.message).toContain("mobile number");
    expect((await api().get("/api/otp/users").set(bearer(owner))).body.users.find((u: { id: string }) => u.id === none)).toMatchObject({
      enabled: false,
      needsNumber: false,
    });

    // A login that was allowed codes before this rule has codes "on" but no number: nobody is asked for one.
    await Admin.updateOne({ _id: none }, { $set: { otpEnabled: true, otpContacts: [] } });
    const row = (await api().get("/api/otp/users").set(bearer(owner))).body.users.find((u: { id: string }) => u.id === none);
    expect(row).toMatchObject({ enabled: false, needsNumber: true, contacts: [] });
    const direct = await signIn("txt3", "Passw0rd!1");
    expect(direct.status).toBe(200);
    expect(direct.body.token).toBeTruthy();
    expect(direct.body.otpRequired).toBeUndefined();
    expect(sms.sent).toHaveLength(0);
    // No code can be handed over for it either.
    expect((await api().post(`/api/otp/users/admin/${none}/codes`).set(bearer(owner)).send({})).status).toBe(409);
    expect((await api().get("/api/admins").set(bearer(owner))).body.find((a: { username: string }) => a.username === "txt3").otpEnabled).toBe(false);

    // Giving it a number turns the codes on.
    const fixed = await allow(none, "9876543210");
    expect(fixed.status).toBe(200);
    expect(fixed.body.user).toMatchObject({ enabled: true, needsNumber: false });
    resetOtpGuards();
    const asked = await signIn("txt3", "Passw0rd!1");
    expect(asked.body).toMatchObject({ otpRequired: true, canText: true, smsSent: true });
  });

  it("does not let a code sign in a cashier login that has no number", async () => {
    const id = await makeAdmin("txt3c", { loginArea: "cashier", permissions: { pos: "edit" } });
    await allow(id, "9876543210");
    const code = (await api().post(`/api/otp/users/admin/${id}/codes`).set(bearer(owner)).send({})).body.codes[0].code as string;
    await Admin.updateOne({ _id: id }, { $set: { otpContacts: [] } });
    expect((await codeLogin(code, "cashier")).status).toBe(401);
    await allow(id, "9876543210");
    expect((await codeLogin(code, "cashier")).status).toBe(200);
  });

  it("asks for the code and says so when the texts cannot be sent", async () => {

    const failing = await makeAdmin("txt4");
    await allow(failing, "9876543210");
    sms.works = false;
    const failed = await signIn("txt4", "Passw0rd!1");
    expect(failed.status).toBe(200);
    expect(failed.body).toMatchObject({ otpRequired: true, canText: true, smsSent: false, smsFailed: true });
    expect(await SignInCode.countDocuments({ targetId: failing, channel: "sms", revokedAt: null })).toBe(0);
    // A code the authoriser hands over still works.
    sms.works = true;
    resetOtpGuards();
    const handed = (await api().post(`/api/otp/users/admin/${failing}/codes`).set(bearer(owner)).send({})).body.codes[0];
    const step2 = await signIn("txt4", "Passw0rd!1");
    expect((await secondStep(step2.body.challenge, handed.code)).status).toBe(200);
  });

  it("writes why a text could not be sent in the audit log, and says when a limit held a new one back", async () => {
    const id = await makeAdmin("txt7b");
    await allow(id, "9876543210");
    sms.works = false;
    const failed = await signIn("txt7b", "Passw0rd!1");
    expect(failed.body).toMatchObject({ canText: true, smsSent: false, smsFailed: true });
    // The person signing in only learns that it failed; the owner can read Fast2SMS's own reason in the log.
    expect(JSON.stringify(failed.body)).not.toContain("website verification");
    const line = (await audit("auth.otp.sms")).find((e) => e.summary.includes("txt7b") && e.summary.includes("could not be sent"));
    expect(line?.summary).toContain("******3210");
    expect(line?.summary).toContain("Before using this API you need to complete website verification");

    // A second password step within 30 seconds sends nothing and says that a limit, not a failure, is the reason.
    sms.works = true;
    resetOtpGuards();
    const first = await signIn("txt7b", "Passw0rd!1");
    expect(first.body).toMatchObject({ smsSent: true });
    // Fast2SMS's request id is in the audit line, to look the message up in its delivery report.
    const accepted = (await audit("auth.otp.sms")).find((e) => e.summary.includes("txt7b") && e.summary.includes("was texted"));
    expect(accepted?.summary).toContain("Fast2SMS request req-77");
    const held = await signIn("txt7b", "Passw0rd!1");
    expect(held.body).toMatchObject({ canText: true, smsSent: false, smsFailed: false, throttled: "wait" });
    expect(held.body.waitSeconds).toBeGreaterThan(0);
    expect(first.body.throttled).toBeUndefined();
  });

  it("does nothing with texts when the server switch is on", async () => {
    const id = await makeAdmin("txt5");
    await allow(id, "9876543210");
    process.env.OTP_DISABLED = "1";
    const res = await signIn("txt5", "Passw0rd!1");
    expect(res.body.token).toBeTruthy();
    expect(sms.sent).toHaveLength(0);
  });
});

describe("a code texted for a cashier, captain, inventory or kitchen login", () => {
  it("is asked for on the sign-in page and signs the login in", async () => {
    const id = await makeAdmin("txt6", { loginArea: "cashier", permissions: { pos: "edit" } });
    await allow(id, "9876543210");
    const res = await request("txt6", "cashier");
    expect(res.status).toBe(200);
    expect(res.body.message).toContain("If this login can sign in with a code");
    expect(sms.sent).toHaveLength(1);
    const code = lastCode();
    const ok = await codeLogin(code, "cashier");
    expect(ok.status).toBe(200);
    expect(ok.body.admin.username).toBe("txt6");
    expect((await codeLogin(code, "cashier")).status).toBe(401);
    const line = (await audit("auth.otp.login")).find((e) => e.summary.startsWith("txt6 "));
    expect(line!.summary).toContain("a code texted to ******3210");
    expect(line!.summary).toContain("mobile authorised by owner");
  });

  it("gives the same answer when nothing can be sent, so it shows nothing about logins", async () => {
    const noMobile = await makeAdmin("txt7", { loginArea: "cashier", permissions: { pos: "edit" } });
    // Codes on but no number (saved before codes needed one): the same answer as for a login that has none of it.
    await Admin.updateOne({ _id: noMobile }, { $set: { otpEnabled: true } });
    const notAllowed = await makeAdmin("txt8", { loginArea: "cashier", permissions: { pos: "edit" } });
    await addNumber(notAllowed, "9876543210");
    const wrongPage = await makeAdmin("txt9", { loginArea: "captain", permissions: { captain: "edit" } });
    await allow(wrongPage, "9876543210");

    const unknown = await request("nobody-here", "cashier");
    for (const [name, area] of [
      ["txt7", "cashier"],
      ["txt8", "cashier"],
      ["txt9", "cashier"],
      ["owner", "cashier"],
    ]) {
      const res = await request(name, area);
      expect(res.status).toBe(200);
      expect(res.body).toEqual(unknown.body);
    }
    expect(sms.sent).toHaveLength(0);
    expect((await request("txt7", "admin")).status).toBe(400);
    expect((await request("", "cashier")).status).toBe(400);
    process.env.OTP_DISABLED = "1";
    expect((await request("txt6", "cashier")).status).toBe(403);
  });

  it("works for the kitchen's own logins too", async () => {
    const chef = (await api().get("/api/otp/users").set(bearer(owner))).body.users.find(
      (u: { kind: string }) => u.kind === "chef"
    );
    expect((await allow(chef.id, "9988776655", "chef")).status).toBe(200);
    expect((await request("chef1", "chef")).status).toBe(200);
    const code = lastCode();
    expect(sms.sent[0].phone).toBe("919988776655");
    expect((await codeLogin(code, "cashier")).status).toBe(403);
    const ok = await codeLogin(code, "chef");
    expect(ok.status).toBe(200);
    expect(ok.body.chef.username).toBe("chef1");
  });

  it("is limited so a login's phone cannot be flooded with texts", async () => {
    const id = await makeAdmin("txt10", { loginArea: "cashier", permissions: { pos: "edit" } });
    await allow(id, "9876543210");
    await request("txt10", "cashier");
    // Asked again straight away: the same answer, no second text.
    expect((await request("txt10", "cashier")).status).toBe(200);
    expect(sms.sent).toHaveLength(1);
  });

  it("holds more than 5 texts an hour for one login, and 60 for the restaurant", () => {
    const base = Date.now();
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      for (let i = 0; i < 5; i++) {
        vi.setSystemTime(base + i * 31_000);
        expect(checkSend("r1", "admin:x").ok).toBe(true);
        noteSend("r1", "admin:x");
      }
      vi.setSystemTime(base + 5 * 31_000);
      const held = checkSend("r1", "admin:x");
      expect(held).toMatchObject({ ok: false, reason: "hourly" });
      vi.setSystemTime(base + 61 * 60_000);
      expect(checkSend("r1", "admin:x").ok).toBe(true);

      for (let i = 0; i < 60; i++) noteSend("r2", `admin:${i}`);
      expect(checkSend("r2", "admin:new")).toMatchObject({ ok: false, reason: "restaurant" });

      // The restaurant's limit counts text messages, so a login with five numbers uses five at a time.
      for (let i = 0; i < 11; i++) noteSend("r3", `admin:${i}`, 5);
      expect(checkSend("r3", "admin:a", 5).ok).toBe(true);
      noteSend("r3", "admin:a", 5);
      expect(checkSend("r3", "admin:b", 1)).toMatchObject({ ok: false, reason: "restaurant" });
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("a login with several numbers", () => {
  /** An admin with Admin Users access who signs in, so the owner is not the only one who adds numbers. */
  async function makeAuthoriser(username: string) {
    await makeAdmin(username, { permissions: { admins: "edit" } });
    return (await signIn(username, "Passw0rd!1")).body.token as string;
  }

  it("texts a different code to each number, and the audit log names the authoriser of the one that was used", async () => {
    const boss = await makeAuthoriser("boss5");
    const id = await makeAdmin("multi1");
    await allow(id, "9876543210", "admin", owner, "Owner phone");
    await addNumber(id, "9123456780", "Manager Ravi", "admin", boss);

    const step = await signIn("multi1", "Passw0rd!1");
    expect(step.body).toMatchObject({ otpRequired: true, canText: true, smsSent: true, sentTo: "******3210, ******6780" });
    expect(sms.sent.map((m) => m.phone)).toEqual(["919876543210", "919123456780"]);
    const [ownersCode, managersCode] = sms.sent.map((m) => codeIn(m.message));
    expect(ownersCode).not.toBe(managersCode);

    const ok = await secondStep(step.body.challenge, managersCode);
    expect(ok.status).toBe(200);
    // The code that went to the other phone is retired by this sign-in.
    resetOtpGuards();
    expect((await secondStep(step.body.challenge, ownersCode)).status).toBe(401);

    const used = (await audit("auth.otp.twostep")).find((e) => e.summary.startsWith("multi1 "));
    expect(used!.summary).toContain("texted to ******6780 (Manager Ravi;");
    expect(used!.summary).toContain("mobile authorised by boss5");
    const sentLines = (await audit("auth.otp.sms")).filter((e) => e.summary.includes("multi1"));
    expect(sentLines).toHaveLength(2);
    expect(sentLines[0].summary).toContain("texted to ******3210 (Owner phone)");
    expect(sentLines[0].summary).toContain("mobile authorised by owner");
    expect(sentLines[1].summary).toContain("mobile authorised by boss5");
    const stored = await SignInCode.find({ targetId: id, channel: "sms" }).sort({ createdAt: 1 });
    expect(stored.map((c) => [c.sentTo, c.sentToName, c.issuedByName])).toEqual([
      ["******3210", "Owner phone", "owner"],
      ["******6780", "Manager Ravi", "boss5"],
    ]);
  });

  it("still signs in when one of the phones cannot be reached", async () => {
    const id = await makeAdmin("multi2");
    await allow(id, "9876543210", "admin", owner, "Owner phone");
    await addNumber(id, "9123456780", "Manager Ravi");
    sms.failPhones = ["919123456780"];
    const step = await signIn("multi2", "Passw0rd!1");
    expect(step.body).toMatchObject({ otpRequired: true, canText: true, smsSent: true, smsFailed: false, sentTo: "******3210" });
    expect(sms.sent).toHaveLength(1);
    expect(await SignInCode.countDocuments({ targetId: id, channel: "sms", revokedAt: null })).toBe(1);
    expect((await audit("auth.otp.sms")).some((e) => e.summary.includes("could not be sent to ******6780 (Manager Ravi)"))).toBe(true);
    expect((await secondStep(step.body.challenge, codeIn(sms.sent[0].message))).status).toBe(200);

    sms.failPhones = ["919876543210", "919123456780"];
    resetOtpGuards();
    const none = await signIn("multi2", "Passw0rd!1");
    expect(none.body).toMatchObject({ otpRequired: true, smsSent: false, smsFailed: true, sentTo: "******3210, ******6780" });
  });

  it("stops a code that was texted to a number once that number is removed", async () => {
    const id = await makeAdmin("multi3");
    await allow(id, "9876543210", "admin", owner, "Owner phone");
    const lost = await addNumber(id, "9123456780", "Lost phone");
    const step = await signIn("multi3", "Passw0rd!1");
    const [keep, gone] = sms.sent.map((m) => codeIn(m.message));
    await removeNumber(id, lost.body.user.contacts[1].id);
    expect((await secondStep(step.body.challenge, gone)).status).toBe(401);
    // Removing a number retires what was texted to every number: the person asks for a new code.
    resetOtpGuards();
    const again = await resend(step.body.challenge);
    expect(again.body).toMatchObject({ sent: true, sentTo: "******3210" });
    expect((await secondStep(step.body.challenge, keep)).status).toBe(401);
    expect((await secondStep(step.body.challenge, codeIn(sms.sent.at(-1)!.message))).status).toBe(200);
  });

  it("texts every number of a cashier login that asks for a code, and either code signs it in once", async () => {
    const id = await makeAdmin("multi4", { loginArea: "cashier", permissions: { pos: "edit" } });
    await allow(id, "9876543210", "admin", owner, "Cashier");
    await addNumber(id, "9123456780", "Shift manager");
    expect((await request("multi4", "cashier")).status).toBe(200);
    expect(sms.sent).toHaveLength(2);
    const [first, second] = sms.sent.map((m) => codeIn(m.message));
    const ok = await codeLogin(second, "cashier");
    expect(ok.status).toBe(200);
    expect((await codeLogin(first, "cashier")).status).toBe(401);
    const line = (await audit("auth.otp.login")).find((e) => e.summary.startsWith("multi4 "));
    expect(line!.summary).toContain("texted to ******6780 (Shift manager;");
    expect(line!.summary).toContain("mobile authorised by owner");
  });
});

describe("the connection page", () => {
  it("texts the code when none is typed, then accepts it with the password", async () => {
    const id = await makeAdmin("txt11");
    await allow(id, "9876543210");
    const post = (extra: Record<string, string>) =>
      api()
        .post("/api/oauth/authorize")
        .set("X-Forwarded-For", from())
        .type("form")
        .send({
          client_id: "mcp-host",
          redirect_uri: REDIRECT,
          code_challenge: "x".repeat(43),
          code_challenge_method: "S256",
          username: "txt11",
          password: "Passw0rd!1",
          ...extra,
        });
    const first = await post({});
    expect(first.status).toBe(200);
    expect(first.text).toContain("A code was texted to ******3210");
    expect(sms.sent).toHaveLength(1);
    const done = await post({ otp: lastCode() });
    expect(done.status).toBe(302);
    expect(done.headers.location).toContain("code=");
  });
});

describe("sending the code on WhatsApp", () => {
  async function loginWithNumber(username: string, mobile = "9876543210") {
    const id = await makeAdmin(username);
    expect((await allow(id, mobile, "admin")).status).toBe(200);
    return id;
  }

  it("sends the code on WhatsApp when the template is set up, and says so everywhere", async () => {
    sms.whatsapp = true;
    await loginWithNumber("wa1");
    const step = await signIn("wa1", "Passw0rd!1");
    expect(step.body).toMatchObject({ otpRequired: true, smsSent: true, smsFailed: false, channel: "whatsapp", sentTo: "******3210" });
    // Nothing went out as a text: the code is the one WhatsApp was given, 6 letters and digits, for 10 minutes.
    expect(sms.sent).toHaveLength(0);
    expect(sms.whatsappSent).toHaveLength(1);
    expect(sms.whatsappSent[0]).toMatchObject({ phone: "919876543210", minutes: 10 });
    const code = sms.whatsappSent[0].code;
    expect(code).toMatch(/^[A-Z0-9]{6}$/);

    // It signs in once, typed in any case, and the audit log says it came on WhatsApp.
    expect((await secondStep(step.body.challenge, code.toLowerCase())).status).toBe(200);
    expect((await secondStep(step.body.challenge, code)).status).toBe(401);
    const sent = await audit("auth.otp.sms");
    expect(sent.at(-1)!.summary).toContain("A sign-in code was sent on WhatsApp to ******3210");
    expect((await audit("auth.otp.twostep")).at(-1)!.summary).toContain("a code sent on WhatsApp to ******3210");
    expect(await SignInCode.countDocuments({ restaurantId: world.restaurantId, channel: "whatsapp" })).toBeGreaterThan(0);
  });

  it("texts the code instead when WhatsApp does not take it (no WhatsApp on that number, or a wrong template id)", async () => {
    sms.whatsapp = true;
    sms.whatsappWorks = false;
    await loginWithNumber("wa2");
    const step = await signIn("wa2", "Passw0rd!1");
    expect(step.body).toMatchObject({ smsSent: true, channel: "sms" });
    expect(sms.whatsappSent).toHaveLength(0);
    expect(sms.sent).toHaveLength(1);
    expect((await secondStep(step.body.challenge, lastCode())).status).toBe(200);
    expect((await audit("auth.otp.sms")).at(-1)!.summary).toContain("was texted to ******3210");
  });

  it("leaves no usable code behind when neither way works", async () => {
    sms.whatsapp = true;
    sms.whatsappWorks = false;
    sms.works = false;
    await loginWithNumber("wa3");
    const step = await signIn("wa3", "Passw0rd!1");
    expect(step.body).toMatchObject({ otpRequired: true, smsSent: false, smsFailed: true });
    expect((await audit("auth.otp.sms")).at(-1)!.summary).toContain("could not be sent to ******3210");
    expect(await SignInCode.countDocuments({ targetName: "wa3", revokedAt: null, usedAt: null })).toBe(0);
  });

  it("uses WhatsApp for one phone and a text for another, each with its own code", async () => {
    sms.whatsapp = true;
    sms.whatsappFailPhones = ["919123456780"];
    const id = await loginWithNumber("wa4");
    expect((await addNumber(id, "9123456780", "Manager Ravi")).status).toBe(201);
    const step = await signIn("wa4", "Passw0rd!1");
    expect(step.body).toMatchObject({ smsSent: true, channel: "mixed", sentTo: "******3210, ******6780" });
    const onWhatsApp = sms.whatsappSent[0].code;
    const asText = lastCode().replace("-", "");
    expect(onWhatsApp).not.toBe(asText);
    // The text code signs in, and it retires the code that went to WhatsApp.
    expect((await secondStep(step.body.challenge, asText)).status).toBe(200);
    expect((await secondStep(step.body.challenge, onWhatsApp)).status).toBe(401);
  });

  it("sends a cashier's code on WhatsApp too, and asking again says how it went", async () => {
    sms.whatsapp = true;
    const id = await makeAdmin("wa5", { loginArea: "cashier", permissions: { pos: "edit" } });
    await allow(id, "9876543210");
    expect((await request("wa5", "cashier")).status).toBe(200);
    expect(sms.whatsappSent).toHaveLength(1);
    const login = await codeLogin(sms.whatsappSent[0].code, "cashier");
    expect(login.status).toBe(200);
    expect((await audit("auth.otp.login")).at(-1)!.summary).toContain("a code sent on WhatsApp to ******3210");

    const second = await makeAdmin("wa6");
    await allow(second, "9876543211");
    const step = await signIn("wa6", "Passw0rd!1");
    resetOtpGuards();
    const again = await resend(step.body.challenge);
    expect(again.body).toMatchObject({ sent: true, channel: "whatsapp" });
    expect(again.body.message).toContain("sent on WhatsApp to ******3211");
  });

  it("is reported to the sign-in codes page, which shows what the server can send", async () => {
    expect((await api().get("/api/otp/users").set(bearer(owner))).body.whatsappConfigured).toBe(false);
    sms.whatsapp = true;
    expect((await api().get("/api/otp/users").set(bearer(owner))).body.whatsappConfigured).toBe(true);
  });
});

describe("the owner's test message", () => {
  const test = (body: object, token = owner) => api().post("/api/otp/test-send").set(bearer(token)).send(body);

  it("sends one message by the chosen way and answers with what Fast2SMS said", async () => {
    sms.whatsapp = true;
    const ok = await test({ mobile: "98765 43210", via: "whatsapp" });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ via: "whatsapp", to: "******3210", ok: true, detail: "" });
    expect(sms.whatsappSent).toHaveLength(1);
    // The test code is made up and saved nowhere: it signs nobody in.
    expect(await codeLogin(sms.whatsappSent[0].code, "cashier")).toMatchObject({ status: 401 });
    expect((await audit("auth.otp.test")).at(-1)!.summary).toContain("test WhatsApp message to ******3210: Fast2SMS accepted it");

    resetOtpGuards();
    sms.whatsappWorks = false;
    const refused = await test({ mobile: "9876543210", via: "whatsapp" });
    expect(refused.body).toMatchObject({ ok: false, detail: "Invalid OTP ID" });
    expect((await audit("auth.otp.test")).at(-1)!.summary).toContain("not sent (Invalid OTP ID)");

    resetOtpGuards();
    const text = await test({ mobile: "9876543210", via: "sms" });
    expect(text.body).toMatchObject({ via: "sms", ok: true });
    expect(sms.sent.at(-1)!.message).toContain("Test message");
    resetOtpGuards();
    sms.works = false;
    expect((await test({ mobile: "9876543210", via: "sms" })).body).toMatchObject({
      ok: false,
      detail: "Before using this API you need to complete website verification",
    });
  });

  it("is the owner's alone, checks the number and is limited", async () => {
    await makeAdmin("wa7", { permissions: { admins: "edit" } });
    const other = (await signIn("wa7", "Passw0rd!1")).body.token;
    expect((await test({ mobile: "9876543210", via: "sms" }, other)).status).toBe(403);
    expect((await api().post("/api/otp/test-send").send({ mobile: "9876543210", via: "sms" })).status).toBe(401);
    expect((await test({ mobile: "123", via: "sms" })).status).toBe(400);
    expect((await test({ mobile: "9876543210", via: "email" })).status).toBe(400);

    expect((await test({ mobile: "9876543210", via: "sms" })).status).toBe(200);
    const again = await test({ mobile: "9876543210", via: "sms" });
    expect(again.status).toBe(429);
    expect(again.body.message).toContain("Please wait");
  });
});

