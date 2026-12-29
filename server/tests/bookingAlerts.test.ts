import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import Restaurant from "../src/models/Restaurant";
import { resetOtpGuards } from "../src/utils/otp";
import { clearSmsKeyCache } from "../src/utils/sms";
import { api, bearer, createWorld, loginAdmin, World } from "./fixtures";

let world: World;
let owner: string;
let manager: string;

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
  manager = await loginAdmin("manager", "Manager@123");
  await api()
    .put("/api/bookings/settings")
    .set(bearer(owner))
    .send({ enabled: true, openTime: "00:00", closeTime: "23:30", slotMinutes: 30, maxDaysAhead: 7, minNoticeMinutes: 0, maxPartySize: 10 });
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

const tomorrow = () =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(
    new Date(Date.now() + 24 * 60 * 60 * 1000)
  );
const alerts = () => api().get("/api/bookings/alerts").set(bearer(owner));
const add = (mobile: string, name = "") => api().post("/api/bookings/alerts/mobiles").set(bearer(owner)).send({ mobile, name });
const setOn = (enabled: boolean) => api().put("/api/bookings/alerts").set(bearer(owner)).send({ enabled });
const guestRequest = (body: object = {}) =>
  api()
    .post("/api/bookings/public")
    .send({ customerName: "Ravi", phone: "9845012345", partySize: 4, bookingDate: tomorrow(), slotStart: "19:30", source: "website", ...body });

describe("the restaurant's numbers", () => {
  it("are off by default, need a number before switching on, and hold up to 5", async () => {
    const start = await alerts();
    expect(start.status).toBe(200);
    expect(start.body).toMatchObject({ enabled: false, maxMobiles: 5, mobiles: [] });

    const noNumber = await setOn(true);
    expect(noNumber.status).toBe(400);
    expect(noNumber.body.message).toBe("Add a mobile number first, then switch the texts on");

    expect((await add("12345")).body.message).toBe("Enter a valid 10-digit mobile number");
    const first = await add("98450 11111", "Owner");
    expect(first.status).toBe(201);
    expect(first.body.mobiles[0]).toMatchObject({ mobile: "******1111", name: "Owner", addedByName: "owner" });
    expect((await add("+91 9845011111")).status).toBe(409);
    for (const n of ["9845022222", "9845033333", "9845044444", "9845055555"]) expect((await add(n)).status).toBe(201);
    const sixth = await add("9845066666");
    expect(sixth.status).toBe(409);
    expect(sixth.body.message).toBe("There can be at most 5 numbers. Remove one first.");

    // Remove all but the owner's.
    const list = (await alerts()).body.mobiles as { id: string; name: string }[];
    for (const m of list.filter((x) => x.name !== "Owner")) {
      expect((await api().delete(`/api/bookings/alerts/mobiles/${m.id}`).set(bearer(owner))).status).toBe(200);
    }
    expect((await alerts()).body.mobiles).toHaveLength(1);
    // The full numbers never leave the server.
    expect(JSON.stringify((await alerts()).body)).not.toContain("9845011111");
  });

  it("needs Bookings access", async () => {
    expect((await api().get("/api/bookings/alerts")).status).toBe(401);
    expect((await api().post("/api/bookings/alerts/mobiles").set(bearer(manager)).send({ mobile: "9845077777" })).status).toBe(403);
  });
});

describe("texting a guest's booking request", () => {
  it("texts every number once a guest asks for a table, with the note, and audits it", async () => {
    await add("9845088888", "Manager");
    expect((await setOn(true)).body.enabled).toBe(true);

    const res = await guestRequest({ notes: "Window seat please" });
    expect(res.status).toBe(201);
    const toStaff = sent.filter((s) => s.numbers !== "9845012345");
    expect(toStaff.map((s) => s.numbers).sort()).toEqual(["9845011111", "9845088888"]);
    expect(toStaff[0].message).toBe(
      `New table booking request: Ravi (+91 98450 12345), 4 guests on ${tomorrow()} at 7:30 pm. Note: "Window seat please". Confirm it in the admin. - Test Kaffi`
    );
    // The guest still gets their own "request received" text.
    expect(sent.some((s) => s.numbers === "9845012345")).toBe(true);

    const audit = JSON.stringify((await api().get("/api/audit").set(bearer(owner))).body.entries);
    expect(audit).toContain("Texted Ravi's booking request");
    expect(audit).toContain("******8888 (Manager)");
  });

  it("leaves the note out when there is none, and follows edited wording", async () => {
    await api()
      .put("/api/sms/texts")
      .set(bearer(owner))
      .send({ bookingAlert: { template: "Booking: {name}, {guests} pax, {time}. {note}" } });
    await guestRequest({ customerName: "Gita", phone: "9845099999", slotStart: "20:00" });
    const toStaff = sent.filter((s) => s.numbers === "9845011111");
    expect(toStaff.map((s) => s.message)).toEqual(["Booking: Gita, 4 pax, 8:00 pm."]);
    const typo = await api().put("/api/sms/texts").set(bearer(owner)).send({ bookingAlert: { template: "{nmae}" } });
    expect(typo.status).toBe(400);
    await api().put("/api/sms/texts").set(bearer(owner)).send({ bookingAlert: { template: "" } });
  });

  it("does not text the restaurant for a booking staff make, or while switched off", async () => {
    const staff = await api()
      .post("/api/bookings")
      .set(bearer(owner))
      .send({ customerName: "Staff made", phone: "9845070000", partySize: 2, bookingDate: tomorrow(), slotStart: "21:00" });
    expect(staff.status).toBe(201);
    expect(sent.filter((s) => s.numbers === "9845011111")).toHaveLength(0);

    await setOn(false);
    await guestRequest({ customerName: "Off", phone: "9845070001", slotStart: "21:30" });
    expect(sent.filter((s) => s.numbers === "9845011111")).toHaveLength(0);
  });

  it("sends a test to every number, and switches off when the last number goes", async () => {
    await setOn(true);
    const test = await api().post("/api/bookings/alerts/test").set(bearer(owner));
    expect(test.status).toBe(200);
    expect(test.body.results.every((r: { ok: boolean }) => r.ok)).toBe(true);
    expect(sent.filter((s) => s.message.includes("Test guest"))).toHaveLength(2);

    for (const m of (await alerts()).body.mobiles as { id: string }[]) {
      await api().delete(`/api/bookings/alerts/mobiles/${m.id}`).set(bearer(owner));
    }
    expect((await alerts()).body).toMatchObject({ enabled: false, mobiles: [] });
    // The numbers are not in the public booking settings.
    expect(JSON.stringify((await api().get("/api/bookings/public/settings")).body)).not.toContain("mobiles");
    expect((await Restaurant.findById(world.restaurantId))!.bookingAlerts.enabled).toBe(false);
  });
});
