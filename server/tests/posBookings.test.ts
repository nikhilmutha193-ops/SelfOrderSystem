import { beforeAll, describe, expect, it } from "vitest";

import AuditLog from "../src/models/AuditLog";
import Booking from "../src/models/Booking";
import Table from "../src/models/Table";
import { api, bearer, createWorld, loginAdmin, World } from "./fixtures";

let world: World;
let owner: string;
let manager: string;

function dayFromToday(days: number): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(
    new Date(Date.now() + days * 24 * 60 * 60 * 1000)
  );
}

/** A booking written straight to the database, starting `inMinutes` from now (any time of day the tests run). */
function booking(over: Record<string, unknown> = {}, inMinutes = 60, days = 0) {
  const start = new Date(Date.now() + inMinutes * 60_000 + days * 24 * 60 * 60_000);
  return Booking.create({
    restaurantId: world.restaurantId,
    customerName: "Ravi",
    phone: "919845000300",
    partySize: 4,
    bookingDate: dayFromToday(days),
    slotStart: start,
    slotEnd: new Date(start.getTime() + 30 * 60_000),
    status: "pending",
    ...over,
  });
}

const list = (token: string) => api().get("/api/pos/bookings").set(bearer(token));
const seat = (token: string, id: string, body: object = {}) => api().post(`/api/pos/bookings/${id}/seat`).set(bearer(token)).send(body);
const settings = (body: object) =>
  api()
    .put("/api/bookings/settings")
    .set(bearer(owner))
    .send({ enabled: true, openTime: "00:00", closeTime: "23:30", slotMinutes: 30, ...body });

beforeAll(async () => {
  world = await createWorld();
  owner = await loginAdmin();
  manager = await loginAdmin("manager", "Manager@123");
  expect((await settings({})).status).toBe(200);
});

describe("bookings in the POS", () => {
  it("shows bookings in the POS by default and keeps the switch when other settings are saved", async () => {
    const got = await api().get("/api/bookings/settings").set(bearer(owner));
    expect(got.body.showInPos).toBe(true);
    await settings({ showInPos: false });
    await settings({ slotMinutes: 30 });
    expect((await api().get("/api/bookings/settings").set(bearer(owner))).body.showInPos).toBe(false);
    await settings({ showInPos: true });
  });

  it("lists today's and the coming days' bookings for a login with Orders access only", async () => {
    await Booking.deleteMany({});
    const today = await booking({ status: "confirmed", tableId: world.tableIds[0] });
    const later = await booking({ customerName: "Meena" }, 60, 3);
    await booking({ customerName: "Too far" }, 60, 10);
    await booking({ customerName: "Gone", status: "cancelled" });

    const res = await list(manager);
    expect(res.status).toBe(200);
    expect(res.body.showInPos).toBe(true);
    const names = res.body.bookings.map((b: { customerName: string }) => b.customerName);
    expect(names).toEqual(["Ravi", "Meena"]);
    expect(res.body.todayCount).toBe(1);
    const row = res.body.bookings.find((b: { _id: string }) => b._id === today._id.toString());
    expect(row).toMatchObject({ tableCode: expect.any(String), partySize: 4, phoneDisplay: expect.any(String), late: false });
    expect(res.body.bookings.find((b: { _id: string }) => b._id === later._id.toString()).bookingDate).toBe(dayFromToday(3));

    // The manager has no Bookings access: the Bookings page's own list stays closed.
    expect((await api().get("/api/bookings").set(bearer(manager))).status).toBe(403);
  });

  it("hides the list and refuses seating while the POS switch is off", async () => {
    await Booking.deleteMany({});
    const b = await booking({ status: "confirmed", tableId: world.tableIds[0] });
    await settings({ showInPos: false });
    const res = await list(manager);
    expect(res.body).toMatchObject({ showInPos: false, bookings: [], todayCount: 0 });
    expect((await seat(manager, b._id.toString())).status).toBe(403);
    await settings({ showInPos: true });
  });

  it("seats a confirmed booking on its table and gives the POS the guest's details", async () => {
    await Booking.deleteMany({});
    const b = await booking({ status: "confirmed", tableId: world.tableIds[0] });
    const res = await seat(manager, b._id.toString());
    expect(res.status).toBe(200);
    expect(res.body.table._id).toBe(world.tableIds[0]);
    expect(res.body.guest).toEqual({ customerName: "Ravi", customerPhone: "919845000300", members: 4 });
    const saved = await Booking.findById(b._id);
    expect(saved?.status).toBe("seated");
    expect(saved?.seatedAt).toBeTruthy();
    const audit = await AuditLog.findOne({ action: "bookings.seat" }).sort({ createdAt: -1 });
    expect(audit?.summary).toMatch(/Seated Ravi's party \(4 guests\) at table .* from the POS/);

    // Seated today stays on the list (marked seated) but no longer counts.
    const after = await list(manager);
    expect(after.body.bookings[0].status).toBe("seated");
    expect(after.body.todayCount).toBe(0);
    // Twice is refused.
    expect((await seat(manager, b._id.toString())).status).toBe(409);
  });

  it("seats a pending booking at a table picked at the counter, and needs a table when it has none", async () => {
    await Booking.deleteMany({});
    const b = await booking();
    const none = await seat(manager, b._id.toString());
    expect(none.status).toBe(400);
    expect(none.body.message).toBe("Choose a table to seat the guests at");
    const ok = await seat(manager, b._id.toString(), { tableId: world.tableIds[1] });
    expect(ok.status).toBe(200);
    const saved = await Booking.findById(b._id);
    expect(saved?.status).toBe("seated");
    expect(saved?.tableId?.toString()).toBe(world.tableIds[1]);
    expect(saved?.confirmedAt).toBeTruthy();
  });

  it("refuses a table in use, a table reserved for someone else, and a booking for another day", async () => {
    await Booking.deleteMany({});
    await Table.updateOne({ _id: world.tableIds[2] }, { status: "occupied" });
    const b = await booking();
    const busy = await seat(manager, b._id.toString(), { tableId: world.tableIds[2] });
    expect(busy.status).toBe(409);
    expect(busy.body.message).toMatch(/is in use/);
    await Table.updateOne({ _id: world.tableIds[2] }, { status: "available" });

    // Someone else's booking holds table 1 right now.
    await booking({ customerName: "Asha", status: "confirmed", tableId: world.tableIds[0] }, -5);
    const held = await seat(manager, b._id.toString(), { tableId: world.tableIds[0] });
    expect(held.status).toBe(409);
    expect(held.body.message).toMatch(/reserved for Asha/);

    const tomorrow = await booking({ customerName: "Later" }, 60, 1);
    const early = await seat(manager, tomorrow._id.toString(), { tableId: world.tableIds[1] });
    expect(early.status).toBe(409);
    expect(early.body.message).toBe("Only today's bookings can be seated");
  });

  it("marks a booking whose time has come as late", async () => {
    await Booking.deleteMany({});
    await booking({ status: "confirmed", tableId: world.tableIds[1] }, -10);
    const res = await list(manager);
    expect(res.body.bookings[0].late).toBe(true);
    expect(res.body.todayCount).toBe(1);
  });

  it("gives the admin header today's count, lateness and the requests to confirm, for Bookings access only", async () => {
    await Booking.deleteMany({});
    await booking({ status: "confirmed", tableId: world.tableIds[0] });
    await booking({ customerName: "Asha" }, 90);
    await booking({ customerName: "Meena" }, 60, 2);
    await booking({ customerName: "Seated", status: "seated" });
    const res = await api().get("/api/bookings/summary").set(bearer(owner));
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ enabled: true, today: 2, late: false, pending: 2 });

    await booking({ customerName: "Late", status: "confirmed", tableId: world.tableIds[1] }, -5);
    expect((await api().get("/api/bookings/summary").set(bearer(owner))).body).toMatchObject({ today: 3, late: true });

    // No Bookings access: refused (the icon is not shown).
    expect((await api().get("/api/bookings/summary").set(bearer(manager))).status).toBe(403);

    await settings({ enabled: false });
    expect((await api().get("/api/bookings/summary").set(bearer(owner))).body).toEqual({ enabled: false, today: 0, late: false, pending: 0 });
    await settings({ enabled: true });
  });
});
