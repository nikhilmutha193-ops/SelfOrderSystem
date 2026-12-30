import { beforeAll, describe, expect, it } from "vitest";

import FoodItem from "../src/models/FoodItem";
import OrderItem from "../src/models/OrderItem";
import { api, bearer, counterOrder, createWorld, loginAdmin, loginChef, World } from "./fixtures";

let world: World;
let owner: string;

const todayIst = () =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());

type Line = { foodItemId: string; quantity: number; modifiers?: { groupName: string; label: string }[] };

async function paidOrder(lines: Line[]) {
  const id = await counterOrder(owner, lines as { foodItemId: string; quantity: number }[]);
  const paid = await api().patch(`/api/orders/${id}/pay`).set(bearer(owner)).send({ paymentMethod: "cash" });
  expect(paid.status).toBe(200);
  return id;
}

const large = [{ groupName: "Size", label: "Large" }];

beforeAll(async () => {
  world = await createWorld();
  owner = await loginAdmin();
  // Coffee has Size: Large (+₹40). 3 large coffees and 1 plain one; a dosa with no options.
  await paidOrder([
    { foodItemId: world.food.coffee, quantity: 2, modifiers: large },
    { foodItemId: world.food.dosa, quantity: 2 },
  ]);
  await paidOrder([
    { foodItemId: world.food.coffee, quantity: 1, modifiers: large },
    { foodItemId: world.food.coffee, quantity: 1 },
  ]);
  // An option nobody picked: on the dosa, still on the menu.
  await FoodItem.updateOne(
    { _id: world.food.dosa },
    { $set: { modifierGroups: [{ name: "Add-ons", type: "multi", required: false, options: [{ label: "Extra ghee", priceDelta: 15 }] }] } }
  );
  // An open (unpaid) order with a large coffee does not count.
  await counterOrder(owner, [{ foodItemId: world.food.coffee, quantity: 5, modifiers: large }] as Line[] as { foodItemId: string; quantity: number }[]);
});

const report = (query = "") => {
  const today = todayIst();
  return api().get(`/api/analytics/menu-engineering/options?from=${today}&to=${today}${query}`).set(bearer(owner));
};

describe("GET /api/analytics/menu-engineering/options", () => {
  it("lists each option with how often it was picked, what it added and the share of the dish's plates", async () => {
    const res = await report();
    expect(res.status).toBe(200);
    expect(res.body.options).toHaveLength(1);
    const option = res.body.options[0];
    expect(option).toMatchObject({
      group: "Size",
      label: "Large",
      plates: 3,
      extra: 120,
      priceDelta: 40,
      orders: 2,
      dishPlates: 4,
      sharePercent: 75,
    });
    expect(option.dishes).toEqual([
      expect.objectContaining({ key: world.food.coffee, plates: 3, dishPlates: 4, sharePercent: 75, extra: 120 }),
    ]);
    expect(res.body.totals).toMatchObject({ options: 1, plates: 3, extra: 120, platesWithOptions: 3, totalPlates: 6 });
    expect(res.body.neverPicked).toEqual([
      expect.objectContaining({ group: "Add-ons", label: "Extra ghee", priceDelta: 15, dishes: ["Masala Dosa"] }),
    ]);
  });

  it("counts free plates as picked but adds nothing for them, and leaves refunded plates out", async () => {
    const line = await OrderItem.findOne({ foodItemId: world.food.coffee, quantity: 2, "modifiers.0": { $exists: true } });
    await OrderItem.updateOne({ _id: line!._id }, { $set: { freeQty: 1 } });
    let option = (await report()).body.options[0];
    expect(option).toMatchObject({ plates: 3, extra: 80 });

    await OrderItem.updateOne({ _id: line!._id }, { $set: { refundedQty: 1, freeQty: 0 } });
    option = (await report()).body.options[0];
    expect(option).toMatchObject({ plates: 2, extra: 80 });
    await OrderItem.updateOne({ _id: line!._id }, { $set: { refundedQty: 0 } });
  });

  it("follows the part of the day and refuses half a range", async () => {
    await OrderItem.updateMany({}, { $set: { kotPrintedAt: new Date(Date.now()) } });
    const hour = Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit", hourCycle: "h23" }).format(new Date()));
    const other = (hour + 3) % 24;
    const elsewhere = await report(`&fromHour=${other}&toHour=${(other + 1) % 24 || 24}`);
    expect(elsewhere.status).toBe(200);
    expect(elsewhere.body.options).toHaveLength(0);
    expect((await report(`&fromHour=${other}`)).status).toBe(400);
  });

  it("is for admin logins only", async () => {
    const chef = await loginChef();
    expect((await api().get("/api/analytics/menu-engineering/options").set(bearer(chef))).status).toBe(403);
    expect((await api().get("/api/analytics/menu-engineering/options")).status).toBe(401);
  });
});
