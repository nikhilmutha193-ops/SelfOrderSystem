import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import Admin from "../src/models/Admin";
import AuditLog from "../src/models/AuditLog";
import SmsConfig from "../src/models/SmsConfig";
import { clearSmsLimitsCache } from "../src/modules/otp/otp.limits";
import { resetOtpGuards } from "../src/utils/otp";
import { hashPassword } from "../src/utils/password";
import { clearSmsKeyCache, smsKeys, trySendSms, whatsappOtpConfigured } from "../src/utils/sms";
import { api, bearer, createWorld, loginAdmin, type World } from "./fixtures";

const GOOD_KEY = "GoodKey1234567890abcdWXYZ";
let world: World;
let owner: string;

// A stand-in for Fast2SMS: the wallet call accepts GOOD_KEY (and any key starting "Good"), sends record the key used.
const used: string[] = [];
const realFetch = globalThis.fetch;
const env = { key: process.env.FAST2SMS_API_KEY, otp: process.env.FAST2SMS_OTP_ID };

beforeAll(async () => {
  vi.stubGlobal("fetch", async (input: string | URL, init: RequestInit = {}) => {
    const url = String(input);
    if (!url.startsWith("https://www.fast2sms.com/")) return realFetch(input, init);
    const key = String((init.headers as Record<string, string>)?.authorization ?? "");
    const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
    if (url.endsWith("/dev/wallet")) {
      return key.startsWith("Good")
        ? json(200, { return: true, wallet: "120.5000", sms_count: 600 })
        : json(401, { return: false, status_code: 412, message: "Invalid Authentication, Check Authorization Key" });
    }
    used.push(key);
    return json(200, { return: true, request_id: "r1", message: ["SMS sent successfully."] });
  });
  world = await createWorld();
  owner = await loginAdmin();
});

afterAll(() => {
  vi.unstubAllGlobals();
  if (env.key === undefined) delete process.env.FAST2SMS_API_KEY;
  else process.env.FAST2SMS_API_KEY = env.key;
  if (env.otp === undefined) delete process.env.FAST2SMS_OTP_ID;
  else process.env.FAST2SMS_OTP_ID = env.otp;
});

beforeEach(() => {
  used.length = 0;
  delete process.env.FAST2SMS_API_KEY;
  delete process.env.FAST2SMS_OTP_ID;
  clearSmsKeyCache();
});

const get = (token = owner) => api().get("/api/otp/sms-settings").set(bearer(token));
const put = (body: object, token = owner) => api().put("/api/otp/sms-settings").set(bearer(token)).send(body);

describe("the Fast2SMS settings in the admin", () => {
  it("are the owner's alone", async () => {
    await Admin.create({
      restaurantId: world.restaurantId,
      username: "usersadmin",
      passwordHash: await hashPassword("Passw0rd!1"),
      securityQuestion: "q",
      securityAnswerHash: await hashPassword("a"),
      permissions: new Map([["admins", "edit"]]),
    });
    const other = await loginAdmin("usersadmin", "Passw0rd!1");
    expect((await get(other)).status).toBe(403);
    expect((await put({ apiKey: GOOD_KEY }, other)).status).toBe(403);
    expect((await api().delete("/api/otp/sms-settings").set(bearer(other))).status).toBe(403);
  });

  it("say where the key comes from before anything is saved", async () => {
    expect((await get()).body).toMatchObject({ source: "none", savedKey: false, serverKeySet: false });
    process.env.FAST2SMS_API_KEY = "EnvKey123";
    expect((await get()).body).toMatchObject({ source: "env", serverKeySet: true });
  });

  it("refuse a key Fast2SMS rejects, and save nothing", async () => {
    const res = await put({ apiKey: "WrongKey123" });
    expect(res.status).toBe(400);
    expect(res.body.message).toContain("Fast2SMS refused this key");
    expect(res.body.message).toContain("Invalid Authentication");
    expect(await SmsConfig.countDocuments({ restaurantId: world.restaurantId })).toBe(0);
  });

  it("check a good key with the wallet balance, keep it sealed and never send it back", async () => {
    process.env.FAST2SMS_API_KEY = "EnvKey123";
    const res = await put({ apiKey: GOOD_KEY, otpId: "OTP-111" });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      source: "admin",
      otpIdSource: "admin",
      savedKey: true,
      keyLast4: "WXYZ",
      otpId: "OTP-111",
      updatedByName: "owner",
      check: { ok: true, balance: "120.5000" },
    });
    expect(JSON.stringify(res.body)).not.toContain(GOOD_KEY);
    expect(JSON.stringify((await get()).body)).not.toContain(GOOD_KEY);
    const stored = await SmsConfig.findOne({ restaurantId: world.restaurantId }).lean();
    expect(stored!.apiKeyEnc).toBeTruthy();
    expect(stored!.apiKeyEnc).not.toContain(GOOD_KEY);
    expect((await AuditLog.findOne({ action: "auth.otp.smskey" }).sort({ createdAt: -1 }))!.summary).toContain("ending WXYZ");
    expect(JSON.stringify(await AuditLog.find({ action: "auth.otp.smskey" }).lean())).not.toContain(GOOD_KEY);

    // The saved key wins over the server's, for texts and WhatsApp alike.
    const sent = await trySendSms("919845000000", "Hi", world.restaurantId);
    expect(sent.ok).toBe(true);
    expect(used).toEqual([GOOD_KEY]);
    expect(await whatsappOtpConfigured(world.restaurantId)).toBe(true);
    expect((await api().get("/api/otp/users").set(bearer(owner))).body).toMatchObject({ smsConfigured: true, whatsappConfigured: true });
  });

  it("keep the saved key when only the WhatsApp OTP ID changes", async () => {
    await put({ apiKey: GOOD_KEY });
    const res = await put({ otpId: "" });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ savedKey: true, keyLast4: "WXYZ", otpId: "", otpIdSource: "none" });
    expect((await smsKeys(world.restaurantId)).apiKey).toBe(GOOD_KEY);
  });

  it("go back to the server's key when removed", async () => {
    await put({ apiKey: GOOD_KEY });
    process.env.FAST2SMS_API_KEY = "EnvKey123";
    const res = await api().delete("/api/otp/sms-settings").set(bearer(owner));
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ source: "env", savedKey: false });
    await trySendSms("919845000000", "Hi", world.restaurantId);
    expect(used).toEqual(["EnvKey123"]);
  });
});

describe("the sending limits in the admin", () => {
  const limits = (body: object, token = owner) => api().put("/api/otp/sms-limits").set(bearer(token)).send(body);
  const test = (mobile: string) => api().post("/api/otp/test-send").set(bearer(owner)).send({ mobile, via: "sms" });

  beforeEach(async () => {
    process.env.FAST2SMS_API_KEY = "EnvKey123";
    resetOtpGuards();
    await api().delete("/api/otp/sms-limits").set(bearer(owner));
    clearSmsLimitsCache();
  });

  it("start at the defaults and are shown with their ranges", async () => {
    const res = await get();
    expect(res.body.limits).toEqual({ codeWaitSeconds: 30, codesPerHour: 5, restaurantPerHour: 60, testWaitSeconds: 10, testsPerHour: 20 });
    expect(res.body.limitRanges.codesPerHour).toEqual({ min: 1, max: 50 });
  });

  it("are the owner's alone and must stay within their ranges", async () => {
    const other = await loginAdmin("usersadmin", "Passw0rd!1");
    expect((await limits({ testsPerHour: 30 }, other)).status).toBe(403);
    const low = await limits({ codeWaitSeconds: 2 });
    expect(low.status).toBe(400);
    expect(low.body.message).toBe("Wait between codes must be a whole number from 10 to 600");
    expect((await limits({ testsPerHour: 2.5 })).status).toBe(400);
  });

  it("are used for test messages, saved in the audit log, and the counters can be cleared", async () => {
    const saved = await limits({ testWaitSeconds: 5, testsPerHour: 2 });
    expect(saved.status).toBe(200);
    expect(saved.body.limits).toMatchObject({ testWaitSeconds: 5, testsPerHour: 2, codesPerHour: 5 });
    expect((await AuditLog.findOne({ action: "auth.otp.limits" }).sort({ createdAt: -1 }))!.summary).toContain("tests an hour 20 → 2");

    expect((await test("9845000001")).status).toBe(200);
    const tooSoon = await test("9845000001");
    expect(tooSoon.status).toBe(429);
    expect(tooSoon.body.message).toMatch(/Please wait \d seconds? before sending another test/);

    const cleared = await api().post("/api/otp/sms-limits/clear-counters").set(bearer(owner));
    expect(cleared.status).toBe(200);
    expect((await test("9845000001")).status).toBe(200);
    clearSmsLimitsCache();
    // Two tests this hour (after clearing): the hourly limit holds the third.
    resetOtpGuards();
    await limits({ testWaitSeconds: 5, testsPerHour: 1 });
    expect((await test("9845000002")).status).toBe(200);
    const hourly = await test("9845000002");
    expect(hourly.status).toBe(429);
  });

  it("go back to the defaults, and keep the saved key when the key is removed", async () => {
    await put({ apiKey: GOOD_KEY });
    await limits({ codesPerHour: 12 });
    await api().delete("/api/otp/sms-settings").set(bearer(owner));
    expect((await get()).body.limits.codesPerHour).toBe(12);
    const reset = await api().delete("/api/otp/sms-limits").set(bearer(owner));
    expect(reset.body.limits.codesPerHour).toBe(5);
  });

  it("tell the sign-in pages how long to wait before a new code", async () => {
    await limits({ codeWaitSeconds: 45 });
    const res = await api().post("/api/auth/otp/request").send({ username: "nobody", area: "cashier" });
    expect(res.status).toBe(200);
    expect(res.body.resendSeconds).toBe(45);
  });
});
