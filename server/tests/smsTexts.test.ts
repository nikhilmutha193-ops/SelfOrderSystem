import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import AuditLog from "../src/models/AuditLog";
import Customer from "../src/models/Customer";
import { resetOtpGuards } from "../src/utils/otp";
import { clearSmsKeyCache } from "../src/utils/sms";
import { api, bearer, createWorld, loginAdmin, World } from "./fixtures";

let world: World;
let owner: string;

// A stand-in for Fast2SMS: records each text (number and message) the app sends.
const sent: { numbers: string; message: string }[] = [];
const realFetch = globalThis.fetch;
const env = process.env.FAST2SMS_API_KEY;

beforeAll(async () => {
  vi.stubGlobal("fetch", async (input: string | URL, init: RequestInit = {}) => {
    const url = String(input);
    if (!url.startsWith("https://www.fast2sms.com/")) return realFetch(input, init);
    const q = new URL(url).searchParams;
    sent.push({ numbers: q.get("numbers") ?? "", message: q.get("message") ?? "" });
    return new Response(JSON.stringify({ return: true, request_id: "r1" }), { status: 200, headers: { "Content-Type": "application/json" } });
  });
  process.env.FAST2SMS_API_KEY = "EnvKey123";
  clearSmsKeyCache();
  world = await createWorld();
  owner = await loginAdmin();
});

afterAll(() => {
  vi.unstubAllGlobals();
  if (env === undefined) delete process.env.FAST2SMS_API_KEY;
  else process.env.FAST2SMS_API_KEY = env;
});

beforeEach(() => {
  sent.length = 0;
  resetOtpGuards();
});

const texts = () => api().get("/api/sms/texts").set(bearer(owner));
const save = (body: object) => api().put("/api/sms/texts").set(bearer(owner)).send(body);
const textOf = async (kind: string) =>
  ((await texts()).body.texts as { kind: string; template: string; enabled: boolean; isDefault: boolean; preview: string }[]).find(
    (t) => t.kind === kind
  )!;

function tomorrow(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(
    new Date(Date.now() + 24 * 60 * 60 * 1000)
  );
}

async function confirmBooking(name: string, phone: string, slot: string) {
  await api().put("/api/bookings/settings").set(bearer(owner)).send({ enabled: true, openTime: "11:00", closeTime: "22:00", slotMinutes: 30 });
  const booking = await api()
    .post("/api/bookings")
    .set(bearer(owner))
    .send({ customerName: name, phone, partySize: 2, bookingDate: tomorrow(), slotStart: slot });
  expect(booking.status).toBe(201);
  const confirmed = await api().post(`/api/bookings/${booking.body._id}/confirm`).set(bearer(owner)).send({ tableId: world.tableIds[0] });
  expect(confirmed.status).toBe(200);
  return booking.body._id as string;
}

describe("the wording of the text messages", () => {
  it("starts at the defaults, with a preview from sample values", async () => {
    const res = await texts();
    expect(res.status).toBe(200);
    expect(res.body.texts.map((t: { kind: string }) => t.kind)).toEqual(["signInCode", "bookingRequested", "bookingAlert", "bookingConfirmed", "bookingCancelled", "birthday", "test"]);
    const code = await textOf("signInCode");
    expect(code).toMatchObject({ isDefault: true, enabled: true });
    expect(code.preview).toContain("K7M-2QX is your sign-in code for Test Kaffi");
  });

  it("refuses unknown placeholders, a sign-in text without {code}, and switching the sign-in text off", async () => {
    const unknown = await save({ bookingConfirmed: { template: "Hi {nmae}, see you at {time}" } });
    expect(unknown.status).toBe(400);
    expect(unknown.body.message).toBe("Table booking confirmed: {nmae} is not a placeholder you can use here");
    const noCode = await save({ signInCode: { template: "Your code for {restaurant}" } });
    expect(noCode.status).toBe(400);
    expect(noCode.body.message).toBe("Sign-in code: the text must contain {code}");
    expect((await save({ signInCode: { enabled: false } })).status).toBe(400);
    expect((await save({ test: { template: "x".repeat(481) } })).status).toBe(400);
  });

  it("sends a booking confirmation in the restaurant's own words, and nothing once it is switched off", async () => {
    const saved = await save({ bookingConfirmed: { template: "Namaste {name}! Table booked at {restaurant} on {date}, {time}." } });
    expect(saved.status).toBe(200);
    expect((await textOf("bookingConfirmed")).isDefault).toBe(false);
    expect((await AuditLog.findOne({ action: "settings.smsTexts" }).sort({ createdAt: -1 }))!.summary).toContain("Table booking confirmed text");

    await confirmBooking("Asha", "9845000100", "12:00");
    expect(sent).toHaveLength(1);
    expect(sent[0].numbers).toBe("9845000100");
    expect(sent[0].message).toMatch(/^Namaste Asha! Table booked at Test Kaffi on \d{4}-\d{2}-\d{2}, 12:00 pm\.$/);

    sent.length = 0;
    await save({ bookingConfirmed: { enabled: false } });
    await confirmBooking("Bala", "9845000101", "13:00");
    expect(sent).toHaveLength(0);
    await save({ bookingConfirmed: { enabled: true, template: "" } });
    expect(await textOf("bookingConfirmed")).toMatchObject({ isDefault: true, enabled: true });
  });

  it("uses the saved test message wording for the owner's test button", async () => {
    await save({ test: { template: "Hello from {restaurant}, this is a test." } });
    const res = await api().post("/api/otp/test-send").set(bearer(owner)).send({ mobile: "9845000102", via: "sms" });
    expect(res.status).toBe(200);
    expect(sent.at(-1)!.message).toBe("Hello from Test Kaffi, this is a test.");
  });

  it("edits the birthday wish the Customers page uses", async () => {
    const res = await save({ birthday: { template: "Happy birthday {name}, love from {restaurant}", enabled: true } });
    expect(res.status).toBe(200);
    const birthday = await api().get("/api/customers/birthday-sms-settings").set(bearer(owner));
    expect(birthday.body).toMatchObject({ enabled: true, template: "Happy birthday {name}, love from {restaurant}" });
  });

  it("is read and changed with Restaurant Settings access", async () => {
    const manager = await loginAdmin("manager", "Manager@123");
    expect((await api().get("/api/sms/texts").set(bearer(manager))).status).toBe(403);
  });
});

describe("bulk SMS (campaign) templates in the same place", () => {
  it("fills {name} and {restaurant} for each guest, with \"there\" when the name is not known", async () => {
    await Customer.create([
      { restaurantId: world.restaurantId, phone: "919845000501", name: "Ravi", marketingConsent: true },
      { restaurantId: world.restaurantId, phone: "919845000502", name: "", marketingConsent: true },
    ]);
    const made = await api()
      .post("/api/sms/campaign-templates")
      .set(bearer(owner))
      .send({ name: "Weekend", message: "Hi {name}, 20% off at {restaurant} this weekend!" });
    expect(made.status).toBe(201);
    const audit = await AuditLog.findOne({ action: "settings.smsTemplate.create" });
    expect(audit?.summary).toBe('Saved the campaign template "Weekend"');

    const res = await api().post("/api/customers/sms/campaigns").set(bearer(owner)).send({ message: made.body.message });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ recipientCount: 2, sentCount: 2 });
    const byNumber = Object.fromEntries(sent.map((m) => [m.numbers, m.message]));
    expect(byNumber["9845000501"]).toBe("Hi Ravi, 20% off at Test Kaffi this weekend!");
    expect(byNumber["9845000502"]).toBe("Hi there, 20% off at Test Kaffi this weekend!");
  });
});
