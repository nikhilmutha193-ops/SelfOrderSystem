import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import AuditLog from "../src/models/AuditLog";
import Booking from "../src/models/Booking";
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
  const on = await api()
    .put("/api/bookings/settings")
    .set(bearer(owner))
    .send({ enabled: true, openTime: "00:00", closeTime: "23:30", slotMinutes: 30, maxDaysAhead: 7, minNoticeMinutes: 60, maxPartySize: 6 });
  expect(on.status).toBe(200);
});

afterAll(() => {
  vi.unstubAllGlobals();
  if (env === undefined) delete process.env.FAST2SMS_API_KEY;
  else process.env.FAST2SMS_API_KEY = env;
});

beforeEach(() => {
  sent.length = 0;
});

function dayFromToday(days: number): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(
    new Date(Date.now() + days * 24 * 60 * 60 * 1000)
  );
}

const slots = async (date: string) =>
  (await api().get(`/api/bookings/public/availability?date=${date}`)).body as {
    slotStart: string;
    available: boolean;
    reason: string | null;
  }[];
const request = (body: object) =>
  api()
    .post("/api/bookings/public")
    .send({ customerName: "Asha", phone: "9845000200", partySize: 2, bookingDate: dayFromToday(1), slotStart: "19:00", source: "website", ...body });

describe("booking ahead from the website", () => {
  it("keeps the advance-booking settings and shows them to guests", async () => {
    const settings = await api().get("/api/bookings/public/settings");
    expect(settings.body).toMatchObject({ enabled: true, maxDaysAhead: 7, minNoticeMinutes: 60, maxPartySize: 6 });
  });

  it("lists every slot, marking the ones that can't be booked instead of leaving them out", async () => {
    const tomorrow = await slots(dayFromToday(1));
    expect(tomorrow).toHaveLength(47);
    expect(tomorrow.every((s) => s.available && s.reason === null)).toBe(true);

    // Further ahead than allowed: every slot is there, marked too far.
    const tooFar = await slots(dayFromToday(9));
    expect(tooFar).toHaveLength(47);
    expect(tooFar.every((s) => !s.available && s.reason === "too_far")).toBe(true);

    // Today: past slots and those inside the minimum notice are marked, not dropped.
    const today = await slots(dayFromToday(0));
    expect(today).toHaveLength(47);
    expect(today.filter((s) => !s.available).every((s) => s.reason === "past" || s.reason === "too_soon" || s.reason === "full")).toBe(true);
  });

  it("marks a slot Not available once every table is booked in it", async () => {
    const date = dayFromToday(2);
    for (let i = 0; i < 3; i++) {
      expect((await request({ bookingDate: date, slotStart: "13:00", phone: `984500030${i}` })).status).toBe(201);
    }
    const slot = (await slots(date)).find((s) => s.slotStart === "13:00")!;
    expect(slot).toMatchObject({ available: false, reason: "full" });
    expect((await request({ bookingDate: date, slotStart: "13:00", phone: "9845000309" })).status).toBe(409);
  });

  it("refuses a date too far ahead and a party too big, and texts the guest that the request arrived", async () => {
    const far = await request({ bookingDate: dayFromToday(9) });
    expect(far.status).toBe(400);
    expect(far.body.message).toBe("Tables can be booked up to 7 days ahead");
    const big = await request({ partySize: 8 });
    expect(big.status).toBe(400);
    expect(big.body.message).toBe("For more than 6 guests, please call us to book");

    const ok = await request({ partySize: 4 });
    expect(ok.status).toBe(201);
    expect(ok.body.createdByName).toBe("Guest (website)");
    expect(sent).toHaveLength(1);
    expect(sent[0].message).toBe(`Hi Asha, we have your request for a table for 4 at Test Kaffi on ${dayFromToday(1)} at 7:00 pm. We will text you once it is confirmed.`);
  });

  it("lets staff book any free slot whatever the online rules", async () => {
    const staff = await api()
      .post("/api/bookings")
      .set(bearer(owner))
      .send({ customerName: "Big Group", phone: "9845000201", partySize: 20, bookingDate: dayFromToday(9), slotStart: "12:00" });
    expect(staff.status).toBe(201);
  });
});

describe("a reserved table", () => {
  /** A confirmed booking on the first table that starts in `minutes`. */
  async function reserved(minutes: number, name = "Ravi") {
    const start = new Date(Date.now() + minutes * 60_000);
    return Booking.create({
      restaurantId: world.restaurantId,
      customerName: name,
      phone: "919845000210",
      partySize: 4,
      bookingDate: dayFromToday(0),
      slotStart: start,
      slotEnd: new Date(start.getTime() + 30 * 60_000),
      tableId: world.tableIds[0],
      status: "confirmed",
    });
  }
  const tableRow = async () =>
    ((await api().get("/api/tables").set(bearer(owner))).body as { _id: string; reservation: { customerName: string; current: boolean } | null }[]).find(
      (t) => t._id === world.tableIds[0]
    )!;
  const floorRow = async () =>
    ((await api().get("/api/pos/floor").set(bearer(owner))).body.tables as { _id: string; reservation: { bookingId: string } | null }[]).find(
      (t) => t._id === world.tableIds[0]
    )!;

  it("shows as Reserved on the Tables page and the POS map from half an hour before, and not earlier", async () => {
    const later = await reserved(90, "Later");
    expect((await tableRow()).reservation).toBeNull();
    const soon = await reserved(20, "Soon");
    expect((await tableRow()).reservation).toMatchObject({ customerName: "Soon", current: false, partySize: 4 });
    expect((await floorRow()).reservation).toMatchObject({ bookingId: soon._id.toString() });
    await Booking.deleteMany({ _id: { $in: [later._id, soon._id] } });
  });

  it("can be cancelled only with a reason, which frees the table and is texted to the guest", async () => {
    const booking = await reserved(10, "Meena");
    const noReason = await api().post(`/api/bookings/${booking._id}/cancel`).set(bearer(owner)).send({});
    expect(noReason.status).toBe(400);
    expect(noReason.body.message).toBe("Choose a reason to cancel the booking");

    const res = await api().post(`/api/bookings/${booking._id}/cancel`).set(bearer(owner)).send({ reason: "Guest called to cancel" });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: "cancelled", cancelReason: "Guest called to cancel" });
    expect((await tableRow()).reservation).toBeNull();
    expect(sent.at(-1)!.message).toBe(
      `Hi Meena, your booking at Test Kaffi for ${dayFromToday(0)} has been cancelled. Reason: Guest called to cancel. Contact us if this doesn't seem right.`
    );
    const audit = await AuditLog.findOne({ action: "bookings.cancel" }).sort({ createdAt: -1 });
    expect(audit!.summary).toContain("(table tbl1)");
    expect(audit!.summary).toContain("Guest called to cancel");
  });

  it("leaves the reason out of the text for a no-show, and fills {table} and {guests} in a confirmation", async () => {
    const noShow = await reserved(10, "Kiran");
    await api().post(`/api/bookings/${noShow._id}/no-show`).set(bearer(owner));
    expect(sent.at(-1)!.message).toBe(`Hi Kiran, your booking at Test Kaffi for ${dayFromToday(0)} was marked as a no-show. Contact us if this doesn't seem right.`);

    await api().put("/api/sms/texts").set(bearer(owner)).send({ bookingConfirmed: { template: "Hi {name}, table {table} for {guests} is ready." } });
    const pending = await request({ customerName: "Gita", phone: "9845000220", slotStart: "20:00" });
    const confirm = await api().post(`/api/bookings/${pending.body._id}/confirm`).set(bearer(owner)).send({ tableId: world.tableIds[1] });
    expect(confirm.status).toBe(200);
    expect(sent.at(-1)!.message).toBe("Hi Gita, table tbl2 for 2 is ready.");
  });
});

describe("the Book a table button on the landing page", () => {
  it("is on by default, follows the booking switch, and keeps its text short", async () => {
    const page = await api().get("/api/landing");
    expect(page.body.booking).toEqual({ enabled: true });
    expect(page.body.content.bookButton).toMatchObject({ show: true, label: "Book a table", where: "both" });

    const saved = await api()
      .put("/api/restaurant/landing-content")
      .set(bearer(owner))
      .send({ bookButton: { show: true, label: "Reserve now", where: "hero" } });
    expect(saved.status).toBe(200);
    expect((await api().get("/api/landing")).body.content.bookButton).toMatchObject({ label: "Reserve now", where: "hero" });
    const long = await api()
      .put("/api/restaurant/landing-content")
      .set(bearer(owner))
      .send({ bookButton: { show: true, label: "x".repeat(31), where: "hero" } });
    expect(long.status).toBe(400);
  });
});
