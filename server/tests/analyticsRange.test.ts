import { beforeAll, describe, expect, it } from "vitest";

import Order from "../src/models/Order";
import { addDays, resolvePeriod } from "../src/utils/dateRange";
import { api, bearer, counterOrder, createWorld, loginAdmin, World } from "./fixtures";

let world: World;
let owner: string;

beforeAll(async () => {
  world = await createWorld();
  owner = await loginAdmin();
});

const todayIst = () =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());

describe("report periods", () => {
  it("lists every day of a range, both ends counted, and refuses bad ones", () => {
    const p = resolvePeriod({ from: "2026-02-27", to: "2026-03-02" }, { dayEndTime: "00:00", timezone: "Asia/Kolkata" });
    expect(p.dates).toEqual(["2026-02-27", "2026-02-28", "2026-03-01", "2026-03-02"]);
    // The range runs from the start of the first day to the end of the last one, in the restaurant's timezone.
    expect(p.start.toISOString()).toBe("2026-02-26T18:30:00.000Z");
    expect(p.end?.toISOString()).toBe("2026-03-02T18:30:00.000Z");
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");

    const now = resolvePeriod({ days: 7 }, null);
    expect(now.dates).toHaveLength(7);
    expect(now.end).toBeNull();

    expect(() => resolvePeriod({ from: "2026-03-05", to: "2026-03-01" }, null)).toThrow(/must not be after/);
    expect(() => resolvePeriod({ from: "2026-02-30", to: "2026-03-01" }, null)).toThrow(/Dates must look like/);
    expect(() => resolvePeriod({ from: "2026-03-01" }, null)).toThrow(/both a start date and an end date/);
    expect(() => resolvePeriod({ from: "2024-01-01", to: "2026-01-01" }, null)).toThrow(/at most 366 days/);
  });
});

describe("GET /api/analytics/sales by date range", () => {
  it("gives one row for each day of the range and only counts orders inside it", async () => {
    const today = todayIst();
    // One paid order today, one paid order pushed back to ten days ago.
    const a = await counterOrder(owner, [{ foodItemId: world.food.dosa, quantity: 1 }], "Today");
    const b = await counterOrder(owner, [{ foodItemId: world.food.coffee, quantity: 2 }], "Older");
    for (const id of [a, b]) {
      const paid = await api().patch(`/api/orders/${id}/pay`).set(bearer(owner)).send({ paymentMethod: "cash" });
      expect(paid.status).toBe(200);
    }
    const old = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000);
    await Order.updateOne({ _id: b }, { $set: { checkoutTime: old } });

    const week = await api().get(`/api/analytics/sales?from=${addDays(today, -6)}&to=${today}`).set(bearer(owner));
    expect(week.status).toBe(200);
    expect(week.body).toMatchObject({ from: addDays(today, -6), to: today, days: 7, totalOrders: 1 });
    expect(week.body.byDay).toHaveLength(7);
    expect(week.body.byDay.map((d: { date: string }) => d.date)).toEqual(
      Array.from({ length: 7 }, (_, i) => addDays(today, i - 6))
    );
    expect(week.body.byDay.at(-1)).toMatchObject({ date: today, orders: 1 });
    expect(week.body.byDay.slice(0, 6).every((d: { orders: number }) => d.orders === 0)).toBe(true);

    // A range that holds only the older order.
    const day = addDays(todayIst(), -10);
    const older = await api().get(`/api/analytics/sales?from=${addDays(day, -1)}&to=${addDays(day, 1)}`).set(bearer(owner));
    expect(older.body.totalOrders).toBe(1);
    expect(older.body.byDay).toHaveLength(3);
    expect(older.body.byDay.reduce((n: number, d: { orders: number }) => n + d.orders, 0)).toBe(1);

    // The rolling "last N days" still works, and a bad range is a 400.
    const rolling = await api().get("/api/analytics/sales?days=14").set(bearer(owner));
    expect(rolling.body).toMatchObject({ days: 14, totalOrders: 2 });
    const bad = await api().get(`/api/analytics/sales?from=${today}&to=${addDays(today, -1)}`).set(bearer(owner));
    expect(bad.status).toBe(400);
  });

  it("also takes the range for menu engineering", async () => {
    const today = todayIst();
    const res = await api()
      .get(`/api/analytics/menu-engineering?from=${addDays(today, -2)}&to=${today}`)
      .set(bearer(owner));
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ from: addDays(today, -2), to: today, days: 3 });
    expect(res.body.totals.quantity).toBe(1);
  });
});
