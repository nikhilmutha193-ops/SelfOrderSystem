import { beforeAll, describe, expect, it } from "vitest";

import OrderItem from "../src/models/OrderItem";
import { hourIn, hoursOf, inHourRange } from "../src/modules/menuEngineering/menuEngineering.service";
import { api, bearer, counterOrder, createWorld, loginAdmin, World } from "./fixtures";

let world: World;
let owner: string;

const todayIst = () =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());

/** A moment at hh:mm IST on today's calendar date. */
const atIst = (hour: number, minute = 10) => {
  const [y, m, d] = todayIst().split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d, hour, minute) - 330 * 60 * 1000);
};

async function paidOrder(lines: { foodItemId: string; quantity: number }[], hour: number) {
  const id = await counterOrder(owner, lines, `Hour ${hour}`);
  const paid = await api().patch(`/api/orders/${id}/pay`).set(bearer(owner)).send({ paymentMethod: "cash" });
  expect(paid.status).toBe(200);
  await OrderItem.updateMany({ orderId: id }, { $set: { kotPrintedAt: atIst(hour) } });
  return id;
}

beforeAll(async () => {
  world = await createWorld();
  owner = await loginAdmin();
  await paidOrder([{ foodItemId: world.food.dosa, quantity: 2 }, { foodItemId: world.food.coffee, quantity: 1 }], 9);
  await paidOrder([{ foodItemId: world.food.dosa, quantity: 3 }], 13);
  await paidOrder([{ foodItemId: world.food.coffee, quantity: 4 }], 13);
  await paidOrder([{ foodItemId: world.food.coffee, quantity: 1 }], 23);
});

describe("hour helpers", () => {
  it("reads the hour on the restaurant's clock and handles ranges past midnight", () => {
    expect(hourIn(new Date("2026-12-26T07:45:00Z"), "Asia/Kolkata")).toBe(13);
    expect(hourIn(new Date("2026-12-26T18:30:00Z"), "Asia/Kolkata")).toBe(0);
    expect(inHourRange(14, { fromHour: 12, toHour: 15 })).toBe(true);
    expect(inHourRange(15, { fromHour: 12, toHour: 15 })).toBe(false);
    expect(inHourRange(23, { fromHour: 22, toHour: 2 })).toBe(true);
    expect(inHourRange(1, { fromHour: 22, toHour: 2 })).toBe(true);
    expect(inHourRange(2, { fromHour: 22, toHour: 2 })).toBe(false);
    expect(inHourRange(23, { fromHour: 18, toHour: 24 })).toBe(true);
    expect(hoursOf({ fromHour: 22, toHour: 2 })).toEqual([22, 23, 0, 1]);
    expect(hoursOf(null)).toHaveLength(24);
  });
});

describe("GET /api/analytics/menu-engineering/hourly", () => {
  it("lists each dish's plates by the hour its KOT went out", async () => {
    const today = todayIst();
    const res = await api().get(`/api/analytics/menu-engineering/hourly?from=${today}&to=${today}`).set(bearer(owner));
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ from: today, to: today, days: 1, hours: null, timezone: "Asia/Kolkata" });
    expect(res.body.activeHours).toEqual([9, 13, 23]);
    expect(res.body.totals).toMatchObject({ quantity: 11, dishes: 2 });

    const coffee = res.body.dishes.find((d: { key: string }) => d.key === world.food.coffee);
    const dosa = res.body.dishes.find((d: { key: string }) => d.key === world.food.dosa);
    expect(coffee).toMatchObject({ quantity: 6, byHour: { "9": 1, "13": 4, "23": 1 }, peakHour: 13 });
    expect(dosa).toMatchObject({ quantity: 5, byHour: { "9": 2, "13": 3 }, peakHour: 13 });
    expect(res.body.dishes[0].key).toBe(world.food.coffee);

    const lunch = res.body.byHour.find((h: { hour: number }) => h.hour === 13);
    expect(lunch).toMatchObject({ quantity: 7, orders: 2 });
    expect(lunch.revenue).toBeGreaterThan(0);
  });

  it("keeps to a part of the day, also past midnight, for both reports", async () => {
    const today = todayIst();
    const lunch = await api()
      .get(`/api/analytics/menu-engineering/hourly?from=${today}&to=${today}&fromHour=12&toHour=15`)
      .set(bearer(owner));
    expect(lunch.body.hours).toEqual({ fromHour: 12, toHour: 15 });
    expect(lunch.body.activeHours).toEqual([13]);
    expect(lunch.body.totals.quantity).toBe(7);

    const night = await api()
      .get(`/api/analytics/menu-engineering/hourly?from=${today}&to=${today}&fromHour=22&toHour=2`)
      .set(bearer(owner));
    expect(night.body.activeHours).toEqual([23]);
    expect(night.body.totals.quantity).toBe(1);

    const classified = await api()
      .get(`/api/analytics/menu-engineering?from=${today}&to=${today}&fromHour=12&toHour=15`)
      .set(bearer(owner));
    expect(classified.status).toBe(200);
    expect(classified.body.hours).toEqual({ fromHour: 12, toHour: 15 });
    expect(classified.body.totals.quantity).toBe(7);
    const allDay = await api().get(`/api/analytics/menu-engineering?from=${today}&to=${today}`).set(bearer(owner));
    expect(allDay.body.totals.quantity).toBe(11);
    expect(allDay.body.hours).toBeNull();
  });

  it("takes refunded plates off and refuses half a range", async () => {
    const today = todayIst();
    const item = await OrderItem.findOne({ foodItemId: world.food.coffee, kotPrintedAt: atIst(13) });
    await OrderItem.updateOne({ _id: item!._id }, { $set: { refundedQty: 1 } });
    const res = await api().get(`/api/analytics/menu-engineering/hourly?from=${today}&to=${today}`).set(bearer(owner));
    const coffee = res.body.dishes.find((d: { key: string }) => d.key === world.food.coffee);
    expect(coffee.byHour["13"]).toBe(3);

    const half = await api().get(`/api/analytics/menu-engineering/hourly?from=${today}&to=${today}&fromHour=12`).set(bearer(owner));
    expect(half.status).toBe(400);
    expect(half.body.message).toMatch(/both a start hour and an end hour/);
    const same = await api()
      .get(`/api/analytics/menu-engineering/hourly?from=${today}&to=${today}&fromHour=12&toHour=12`)
      .set(bearer(owner));
    expect(same.status).toBe(400);
    // A login without Analytics access can't read it.
    const manager = await loginAdmin("manager", "Manager@123");
    const refused = await api().get("/api/analytics/menu-engineering/hourly").set(bearer(manager));
    expect(refused.status).toBe(403);
  });
});
