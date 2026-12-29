import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import AuditLog from "../src/models/AuditLog";
import OtpMasterKey from "../src/models/OtpMasterKey";
import { noteSmsDelivered, noteSmsFailed, resetOtpGuards, smsRecentlyFailed } from "../src/utils/otp";
import { api, bearer, createWorld, loginAdmin, type World } from "./fixtures";

const sms = vi.hoisted(() => ({ sent: [] as { phone: string; message: string }[], works: true }));
vi.mock("../src/utils/sms", () => {
  const text = async (phone: string, message: string) => {
    if (!sms.works) return false;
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
    trySendSms: async (phone: string, message: string) => ({ ok: await text(phone, message), detail: "" }),
    // WhatsApp is not set up on this pretend server: codes go out as texts.
    whatsappOtpConfigured: () => false,
    sendWhatsappOtp: async () => ({ ok: false, detail: "not set up" }),
  };
});

let world: World;
let owner: string;
const REDIRECT = "https://mcp.example.com/callback";
const KEY_SHAPE = /^[A-Z0-9]{4}(-[A-Z0-9]{4}){3}$/;

beforeAll(async () => {
  world = await createWorld();
  owner = await loginAdmin();
  process.env.OAUTH_ALLOWED_REDIRECT_URIS = REDIRECT;
});

let n = 0;
beforeEach(() => {
  sms.sent.length = 0;
  sms.works = true;
  resetOtpGuards();
});
afterEach(() => {
  delete process.env.OTP_DISABLED;
});
const from = () => `10.9.${Math.floor(++n / 250)}.${n % 250}`;
const signIn = (username: string, password = "Passw0rd!1", area = "admin") =>
  api().post("/api/auth/admin/login").set("X-Forwarded-For", from()).send({ username, password, area });
const secondStep = (challenge: string, code: string) =>
  api().post("/api/auth/admin/otp").set("X-Forwarded-For", from()).send({ challenge, code });
const codeLogin = (code: string, area: string) =>
  api().post("/api/auth/otp/login").set("X-Forwarded-For", from()).send({ code, area });
/** The master key typed on a cashier, captain, inventory or kitchen page, with the username it is for. */
const keyLogin = (key: string, username: string, area: string) =>
  api().post("/api/auth/otp/login").set("X-Forwarded-For", from()).send({ code: key, username, area });
const textMe = (username: string, area: string) =>
  api().post("/api/auth/otp/request").set("X-Forwarded-For", from()).send({ username, area });

async function makeAdmin(username: string, extra: object = {}) {
  const made = await api().post("/api/admins").set(bearer(owner)).send({ username, password: "Passw0rd!1", ...extra });
  expect(made.status).toBe(201);
  return made.body.id as string;
}
const allow = (id: string, mobile?: string) =>
  api()
    .put(`/api/otp/users/admin/${id}/enabled`)
    .set(bearer(owner))
    .send({ enabled: true, mobile: mobile ?? "9876543210" });
const makeKey = (token = owner) => api().post("/api/otp/master-key").set(bearer(token));
const keyStatus = (token = owner) => api().get("/api/otp/master-key").set(bearer(token));
const setScope = (onlyWhenTextFails: boolean, token = owner) =>
  api().put("/api/otp/master-key").set(bearer(token)).send({ onlyWhenTextFails });
/** A new master key with its scope chosen: by default a bypass at any time, or only when a text could not be sent. */
async function freshKey(onlyWhenTextFails = false): Promise<string> {
  const key = (await makeKey()).body.key as string;
  expect((await setScope(onlyWhenTextFails)).status).toBe(200);
  return key;
}
const audit = (action: string) => AuditLog.find({ restaurantId: world.restaurantId, action }).sort({ createdAt: 1 });

/** An admin-portal login with codes allowed and a number to text them to. */
async function twoStepLogin(username: string, mobile = "9876543210") {
  const id = await makeAdmin(username);
  await allow(id, mobile);
  return id;
}

describe("making the master key", () => {
  it("is the owner's alone, shown once and never kept in the clear", async () => {
    await makeAdmin("mk-boss", { permissions: { admins: "edit" } });
    const boss = (await signIn("mk-boss")).body.token;
    for (const res of [
      await makeKey(boss),
      await keyStatus(boss),
      await setScope(true, boss),
      await api().delete("/api/otp/master-key").set(bearer(boss)),
    ]) {
      expect(res.status).toBe(403);
      expect(res.body.message).toContain("Only the owner");
    }

    expect((await keyStatus()).body.masterKey).toMatchObject({ exists: false, useCount: 0 });
    const made = await makeKey();
    expect(made.status).toBe(201);
    expect(made.body.key).toMatch(KEY_SHAPE);
    // Out of the box it is a bypass: it works at any time.
    expect(made.body.masterKey).toMatchObject({
      exists: true,
      createdByName: "owner",
      hint: `...${made.body.key.slice(-4)}`,
      onlyWhenTextFails: false,
    });

    const status = await keyStatus();
    expect(JSON.stringify(status.body)).not.toContain(made.body.key);
    const stored = await OtpMasterKey.findOne({ restaurantId: world.restaurantId });
    expect(stored!.keyHash).not.toContain(made.body.key.replace(/-/g, ""));
    expect((await audit("auth.otp.masterkey.make")).at(-1)!.summary).toContain(`ends ${made.body.key.slice(-4)}`);
  });

  it("a new key replaces the old one, and removing it stops it", async () => {
    const id = await twoStepLogin("mk-rot");
    const first = (await makeKey()).body.key as string;
    const second = (await makeKey()).body.key as string;
    expect(second).not.toBe(first);
    expect((await audit("auth.otp.masterkey.make")).at(-1)!.summary).toContain("earlier key stopped working");

    sms.works = false;
    const step = await signIn("mk-rot");
    expect((await secondStep(step.body.challenge, first)).status).toBe(401);
    expect((await secondStep(step.body.challenge, second)).status).toBe(200);

    expect((await api().delete("/api/otp/master-key").set(bearer(owner))).status).toBe(200);
    expect((await api().delete("/api/otp/master-key").set(bearer(owner))).status).toBe(404);
    expect((await keyStatus()).body.masterKey.exists).toBe(false);
    resetOtpGuards();
    const again = await signIn("mk-rot");
    expect(again.body.smsFailed).toBe(true);
    expect((await secondStep(again.body.challenge, second)).status).toBe(401);
    expect(id).toBeTruthy();
  });
});

describe("signing in with the master key", () => {
  it("opens the second step when the text could not be sent, and says so in the audit log", async () => {
    await twoStepLogin("mk1");
    const key = await freshKey();
    sms.works = false;
    const step = await signIn("mk1");
    expect(step.body).toMatchObject({ otpRequired: true, canText: true, smsSent: false, smsFailed: true });

    // Typed the way it is read out: any case, spaces for dashes.
    const ok = await secondStep(step.body.challenge, key.toLowerCase().replace(/-/g, " "));
    expect(ok.status).toBe(200);
    expect(ok.body.token).toBeTruthy();

    const line = (await audit("auth.otp.masterkey")).find((e) => e.summary.startsWith("mk1 "));
    expect(line!.summary).toContain("passed the second sign-in step with the master key");
    expect(line!.summary).toContain("text message could not be sent");
    expect(line!.summary).toContain("key made by owner");
    expect(line!.actorName).toBe("mk1");
    expect((await keyStatus()).body.masterKey).toMatchObject({ useCount: 1, lastUsedByName: "mk1" });
  });

  it("works for the owner's own login when their phone cannot be reached", async () => {
    const ownerRow = (await api().get("/api/otp/users").set(bearer(owner))).body.users.find((u: { isOwner: boolean }) => u.isOwner);
    await allow(ownerRow.id, "9876500001");
    const key = await freshKey();
    sms.works = false;
    const step = await signIn("owner", "Owner@123");
    expect(step.body.smsFailed).toBe(true);
    expect((await secondStep(step.body.challenge, key)).status).toBe(200);
  });

  it("is a bypass by default: it signs in while texts are working, and retires the code that was texted", async () => {
    await twoStepLogin("mk2");
    const key = await freshKey();
    const step = await signIn("mk2");
    expect(step.body.smsSent).toBe(true);
    const texted = sms.sent.at(-1)!.message.match(/^([A-Z0-9]{3}-[A-Z0-9]{3}) is your sign-in code/)![1];

    const ok = await secondStep(step.body.challenge, key);
    expect(ok.status).toBe(200);
    expect(ok.body.token).toBeTruthy();
    const line = (await audit("auth.otp.masterkey")).find((e) => e.summary.startsWith("mk2 "));
    expect(line!.summary).toContain("with the master key instead of a code");
    expect(line!.summary).not.toContain("could not be sent");
    // The texted code that was not used is retired, so it cannot be used afterwards.
    expect((await secondStep(step.body.challenge, texted)).status).toBe(401);
  });

  it("is refused while texts are working when the owner limited it to failed texts", async () => {
    await twoStepLogin("mk2b");
    const key = await freshKey(true);
    const step = await signIn("mk2b");
    expect(step.body.smsSent).toBe(true);
    const refused = await secondStep(step.body.challenge, key);
    expect(refused.status).toBe(401);
    expect((await audit("auth.otp.failed")).some((e) => e.summary.startsWith("mk2b "))).toBe(true);
    // The code that was texted still works.
    const code = sms.sent.at(-1)!.message.match(/^([A-Z0-9]{3}-[A-Z0-9]{3}) is your sign-in code/)![1];
    expect((await secondStep(step.body.challenge, code)).status).toBe(200);
  });

  it("opens a login whose text was sent, unless limited to failed texts", async () => {
    const id = await makeAdmin("mk3");
    await allow(id);
    const key = await freshKey();
    const step = await signIn("mk3");
    expect(step.body).toMatchObject({ otpRequired: true, canText: true, smsSent: true, smsFailed: false });
    expect((await secondStep(step.body.challenge, key)).status).toBe(200);

    await setScope(true);
    resetOtpGuards();
    const again = await signIn("mk3");
    expect((await secondStep(again.body.challenge, key)).status).toBe(401);
  });

  it("when limited, only opens the login whose text failed", async () => {
    await twoStepLogin("mk4a");
    await twoStepLogin("mk4b", "9876500002");
    const key = await freshKey(true);
    sms.works = false;
    const failed = await signIn("mk4a");
    sms.works = true;
    const delivered = await signIn("mk4b");
    expect(delivered.body.smsSent).toBe(true);
    expect((await secondStep(delivered.body.challenge, key)).status).toBe(401);
    expect((await secondStep(failed.body.challenge, key)).status).toBe(200);
  });

  it("is refused with a wrong key and counts as a wrong code", async () => {
    await twoStepLogin("mk5");
    await makeKey();
    sms.works = false;
    const step = await signIn("mk5");
    const wrong = await secondStep(step.body.challenge, "AAAA-BBBB-CCCC-DDDD");
    expect(wrong.status).toBe(401);
    expect((await audit("auth.otp.failed")).some((e) => e.summary.startsWith("mk5 "))).toBe(true);
    // Five wrong tries end the pending step, the master key included.
    for (let i = 0; i < 4; i++) await secondStep(step.body.challenge, "AAAA-BBBB-CCCC-DDDD");
    const key = (await OtpMasterKey.findOne({ restaurantId: world.restaurantId }))!;
    expect(key.useCount).toBe(0);
  });

  it("does not sign in a cashier, captain, inventory or kitchen login when no username comes with it (the key names no login)", async () => {
    const id = await makeAdmin("mk6", { loginArea: "cashier", permissions: { pos: "edit" } });
    await allow(id, "9876543210");
    const key = await freshKey();
    sms.works = false;
    expect((await textMe("mk6", "cashier")).status).toBe(200);
    expect((await codeLogin(key, "cashier")).status).toBe(401);
  });

  it("is accepted on the connection page after a text failed", async () => {
    await twoStepLogin("mk7");
    const key = await freshKey();
    sms.works = false;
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
          username: "mk7",
          password: "Passw0rd!1",
          ...extra,
        });
    const first = await post({});
    expect(first.status).toBe(401);
    expect(first.text).toContain("master key");
    const done = await post({ otp: key });
    expect(done.status).toBe(302);
    expect(done.headers.location).toContain("code=");
  });

  it("is accepted on the connection page as a bypass while texts are working", async () => {
    await twoStepLogin("mk7b", "9876500003");
    const key = await freshKey();
    const res = await api()
      .post("/api/oauth/authorize")
      .set("X-Forwarded-For", from())
      .type("form")
      .send({
        client_id: "mcp-host",
        redirect_uri: REDIRECT,
        code_challenge: "x".repeat(43),
        code_challenge_method: "S256",
        username: "mk7b",
        password: "Passw0rd!1",
        otp: key,
      });
    expect(res.status).toBe(302);
    expect(sms.sent).toHaveLength(0);
  });

  it("is not accepted once the server switch is on", async () => {
    await twoStepLogin("mk8");
    const key = await freshKey();
    sms.works = false;
    const step = await signIn("mk8");
    process.env.OTP_DISABLED = "1";
    expect((await secondStep(step.body.challenge, key)).status).toBe(200);
    // With the switch on nobody is asked for a code at all: the key was not what let them in.
    expect((await audit("auth.otp.masterkey")).some((e) => e.summary.startsWith("mk8 "))).toBe(false);
  });
});

describe("choosing when the master key works", () => {
  it("is the owner's setting, kept when a new key is made, and audited", async () => {
    expect((await setScope(true)).status).toBe(200); // a key exists from the earlier tests
    expect((await keyStatus()).body.masterKey.onlyWhenTextFails).toBe(true);
    expect((await audit("auth.otp.masterkey.setting")).at(-1)!.summary).toContain("only when a text message could not be sent");

    const renewed = await makeKey();
    expect(renewed.body.masterKey.onlyWhenTextFails).toBe(true);

    const open = await setScope(false);
    expect(open.body.masterKey.onlyWhenTextFails).toBe(false);
    expect((await audit("auth.otp.masterkey.setting")).at(-1)!.summary).toContain("at any time");

    expect((await api().put("/api/otp/master-key").set(bearer(owner)).send({})).status).toBe(400);
    await api().delete("/api/otp/master-key").set(bearer(owner));
    expect((await setScope(true)).status).toBe(404);
  });
});

describe("remembering that a text failed", () => {
  it("lasts a quarter of an hour and ends when a text gets through", () => {
    const base = Date.now();
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(base);
      expect(smsRecentlyFailed("r1", "admin:x")).toBe(false);
      noteSmsFailed("r1", "admin:x");
      expect(smsRecentlyFailed("r1", "admin:x")).toBe(true);
      expect(smsRecentlyFailed("r1", "admin:y")).toBe(false);
      expect(smsRecentlyFailed("r2", "admin:x")).toBe(false);
      vi.setSystemTime(base + 14 * 60_000);
      expect(smsRecentlyFailed("r1", "admin:x")).toBe(true);
      vi.setSystemTime(base + 16 * 60_000);
      expect(smsRecentlyFailed("r1", "admin:x")).toBe(false);

      noteSmsFailed("r1", "admin:x");
      noteSmsDelivered("r1", "admin:x");
      expect(smsRecentlyFailed("r1", "admin:x")).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("the master key on the cashier, captain, inventory and kitchen pages", () => {
  /** A cashier login with codes allowed and a number: the key stands in for its code. */
  async function cashier(username: string, area = "cashier", permissions: object = { pos: "edit" }) {
    const id = await makeAdmin(username, { loginArea: area, permissions });
    await allow(id, "9876543210");
    return id;
  }

  it("signs a login that has codes on in, with its username, without a code or the password", async () => {
    await cashier("kc1");
    const key = await freshKey();
    const ok = await keyLogin(key, "kc1", "cashier");
    expect(ok.status).toBe(200);
    expect(ok.body.admin).toMatchObject({ username: "kc1", loginArea: "cashier" });
    // The session is a real one.
    expect((await api().get("/api/auth/admin/me").set(bearer(ok.body.token))).status).toBe(200);
    // It is not single use, like at the second step.
    expect((await keyLogin(key.toLowerCase(), "kc1", "cashier")).status).toBe(200);
    expect((await OtpMasterKey.findOne({ restaurantId: world.restaurantId }))!.useCount).toBe(2);
    const line = (await audit("auth.otp.masterkey")).at(-1)!;
    expect(line.actorName).toBe("kc1");
    expect(line.summary).toContain("kc1 signed in with the master key instead of the password");
    expect(line.summary).toContain("key made by owner");
    expect(line.summary).not.toContain("could not be sent");
  });

  it("is refused for the wrong page, a login with codes off, the owner, a made-up name and a wrong key, all alike", async () => {
    await cashier("kc2");
    await makeAdmin("kcoff", { loginArea: "cashier", permissions: { pos: "edit" } });
    const key = await freshKey();
    const refused = [
      await keyLogin(key, "kc2", "captain"),
      await keyLogin(key, "kc2", "inventory"),
      await keyLogin(key, "kcoff", "cashier"),
      await keyLogin(key, "owner", "cashier"),
      await keyLogin(key, "nobody-here", "cashier"),
      await keyLogin("AAAA-BBBB-CCCC-DDDD", "kc2", "cashier"),
    ];
    // The admin portal has no code-only sign-in at all.
    expect((await keyLogin(key, "owner", "admin")).status).toBe(400);
    for (const res of refused) {
      expect(res.status).toBe(401);
      expect(res.body.message).toBe(refused[0].body.message);
    }
    expect((await OtpMasterKey.findOne({ restaurantId: world.restaurantId }))!.useCount).toBe(0);
  });

  it("signs a kitchen login in on the kitchen page", async () => {
    const chef = (await api().get("/api/otp/users").set(bearer(owner))).body.users.find((u: { kind: string }) => u.kind === "chef");
    expect((await api().put(`/api/otp/users/chef/${chef.id}/enabled`).set(bearer(owner)).send({ enabled: true, mobile: "9988776655" })).status).toBe(200);
    const key = await freshKey();
    const ok = await keyLogin(key, chef.username, "chef");
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ chef: { username: chef.username } });
    expect((await audit("auth.otp.masterkey")).at(-1)!.summary).toContain(`${chef.username} signed in with the master key instead of the password`);
    // The kitchen's own page only: another page gets nothing.
    expect((await keyLogin(key, chef.username, "cashier")).status).toBe(401);
  });

  it("when limited to failed texts, only opens a login whose text could not be sent", async () => {
    const id = await cashier("kc3");
    const key = await freshKey(true);
    expect((await keyLogin(key, "kc3", "cashier")).status).toBe(401);
    sms.works = false;
    expect((await textMe("kc3", "cashier")).status).toBe(200);
    const ok = await keyLogin(key, "kc3", "cashier");
    expect(ok.status).toBe(200);
    expect((await audit("auth.otp.masterkey")).at(-1)!.summary).toContain("because the text message could not be sent");
    expect(id).toBeTruthy();
  });

  it("retires the codes already texted to the login", async () => {
    await cashier("kc4");
    const key = await freshKey();
    expect((await textMe("kc4", "cashier")).status).toBe(200);
    const texted = sms.sent.at(-1)!.message.match(/^([A-Z0-9]{3}-[A-Z0-9]{3})/)![1];
    expect((await keyLogin(key, "kc4", "cashier")).status).toBe(200);
    expect((await codeLogin(texted, "cashier")).status).toBe(401);
  });

  it("holds a login after 10 wrong keys, even for the right key, like wrong codes", async () => {
    await cashier("kc5");
    const key = await freshKey();
    for (let i = 0; i < 10; i++) expect((await keyLogin("AAAA-BBBB-CCCC-DDDD", "kc5", "cashier")).status).toBe(401);
    expect((await keyLogin(key, "kc5", "cashier")).status).toBe(429);
  });

  it("does nothing when codes are switched off on the server, or when there is no key", async () => {
    await cashier("kc6");
    expect((await keyLogin("AAAA-BBBB-CCCC-DDDD", "kc6", "cashier")).status).toBe(401);
    const key = await freshKey();
    process.env.OTP_DISABLED = "1";
    expect((await keyLogin(key, "kc6", "cashier")).status).toBe(403);
    delete process.env.OTP_DISABLED;
    await api().delete("/api/otp/master-key").set(bearer(owner));
    expect((await keyLogin(key, "kc6", "cashier")).status).toBe(401);
  });
});
