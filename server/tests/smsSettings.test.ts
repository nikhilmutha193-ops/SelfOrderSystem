import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import Admin from "../src/models/Admin";
import AuditLog from "../src/models/AuditLog";
import SmsConfig from "../src/models/SmsConfig";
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
