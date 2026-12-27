import { beforeAll, describe, expect, it } from "vitest";

import Booking from "../src/models/Booking";
import { api, bearer, createWorld, loginAdmin, World } from "./fixtures";

let world: World;
let owner: string;
const ids: Record<string, string> = {};

const dayFromToday = (days: number) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(
    new Date(Date.now() + days * 24 * 60 * 60 * 1000)
  );
const browse = (query: string) => api().get(`/api/bookings/browse?${query}`).set(bearer(owner));
const names = (body: { bookings: { customerName: string }[] }) => body.bookings.map((b) => b.customerName);

beforeAll(async () => {
  world = await createWorld();
  owner = await loginAdmin();
  await api()
    .put("/api/bookings/settings")
    .set(bearer(owner))
    .send({ enabled: true, openTime: "00:00", closeTime: "23:30", slotMinutes: 30, maxDaysAhead: 30, minNoticeMinutes: 0, maxPartySize: 10 });
  const guest = async (name: string, days: number, slot: string, phone: string) => {
    const res = await api()
      .post("/api/bookings/public")
      .send({ customerName: name, phone, partySize: 2, bookingDate: dayFromToday(days), slotStart: slot, source: "website" });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    ids[name] = res.body._id;
  };
  await guest("Asha", 2, "19:00", "9845000001"); // a request for the day after tomorrow (asked first)
  await guest("Ravi", 1, "20:00", "9845000002"); // a request for tomorrow
  await guest("Kiran", 3, "13:00", "9845000003"); // will be confirmed
  await guest("Gita", 4, "13:00", "9845000004"); // will be cancelled
  await guest("Old Pending", 5, "12:00", "9845000005"); // moved into the past below
  await guest("Old Seated", 6, "12:00", "9845000006"); // moved into the past and seated below

  const tables = (await api().get(`/api/bookings/${ids.Kiran}/tables`).set(bearer(owner))).body as { tableId: string }[];
  const confirmed = await api().post(`/api/bookings/${ids.Kiran}/confirm`).set(bearer(owner)).send({ tableId: tables[0].tableId });
  expect(confirmed.status, JSON.stringify(confirmed.body)).toBe(200);
  const cancelled = await api().post(`/api/bookings/${ids.Gita}/cancel`).set(bearer(owner)).send({ reason: "Guest called to cancel" });
  expect(cancelled.status, JSON.stringify(cancelled.body)).toBe(200);
  // Two bookings whose time is over: one never seated, one seated.
  const past = (days: number) => {
    const start = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
    return { bookingDate: dayFromToday(-days), slotStart: start, slotEnd: new Date(start.getTime() + 30 * 60 * 1000) };
  };
  await Booking.updateOne({ _id: ids["Old Pending"] }, { $set: past(3) });
  await Booking.updateOne({ _id: ids["Old Seated"] }, { $set: { ...past(10), status: "seated", seatedAt: new Date() } });
});

describe("the admin Bookings lists", () => {
  it("Requests: every pending request still to come, oldest asked first, with the tab counts", async () => {
    const res = await browse("view=requests");
    expect(res.status).toBe(200);
    expect(names(res.body)).toEqual(["Asha", "Ravi"]);
    expect(res.body.counts).toEqual({ requests: 2, upcoming: 3 });
    expect(res.body.bookings[0]).toMatchObject({ phoneDisplay: "+91 98450 00001", createdByName: "Guest (website)", outcome: "pending" });
  });

  it("Upcoming: pending and confirmed from now on, soonest first, with the table", async () => {
    const res = await browse("view=upcoming");
    expect(names(res.body)).toEqual(["Ravi", "Asha", "Kiran"]);
    expect(res.body.bookings[2]).toMatchObject({ status: "confirmed", tableCode: expect.any(String) });
  });

  it("History: newest first, what happened to each, by date range, status and search", async () => {
    const res = await browse("view=history");
    expect(res.body).toMatchObject({ from: dayFromToday(-29), to: dayFromToday(0) });
    // Gita's booking is in 4 days, outside the default range (it ends today).
    expect(names(res.body)).toEqual(["Old Pending", "Old Seated"]);
    expect(res.body.bookings.map((b: { outcome: string }) => b.outcome)).toEqual(["not_seated", "seated"]);

    const wide = await browse(`view=history&from=${dayFromToday(-30)}&to=${dayFromToday(10)}`);
    expect(names(wide.body)).toEqual(["Gita", "Old Pending", "Old Seated"]);
    expect(wide.body.bookings[0]).toMatchObject({ outcome: "cancelled", cancelReason: "Guest called to cancel" });

    const range = `from=${dayFromToday(-30)}&to=${dayFromToday(10)}`;
    expect(names((await browse(`view=history&${range}&status=not_seated`)).body)).toEqual(["Old Pending"]);
    expect(names((await browse(`view=history&${range}&status=cancelled`)).body)).toEqual(["Gita"]);
    expect(names((await browse(`view=history&${range}&q=old%20s`)).body)).toEqual(["Old Seated"]);
    expect(names((await browse(`view=history&${range}&q=000004`)).body)).toEqual(["Gita"]);

    const page = await browse(`view=history&${range}&limit=1`);
    expect(page.body).toMatchObject({ total: 3, hasMore: true });
    expect(page.body.bookings).toHaveLength(1);
  });

  it("refuses a bad view or range, and needs Bookings access", async () => {
    expect((await browse("view=everything")).status).toBe(400);
    expect((await browse(`view=history&from=${dayFromToday(1)}&to=${dayFromToday(0)}`)).body.message).toBe(
      "The start date must not be after the end date"
    );
    expect((await api().get("/api/bookings/browse?view=requests")).status).toBe(401);
    const manager = await loginAdmin("manager", "Manager@123");
    expect((await api().get("/api/bookings/browse?view=requests").set(bearer(manager))).status).toBe(403);
  });
});
