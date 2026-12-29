import { beforeAll, describe, expect, it } from "vitest";

import OrderItem from "../src/models/OrderItem";
import { billedItems, ORDER_CANCELLED_REASON } from "../src/utils/billLines";
import { api, bearer, counterOrder, createWorld, loginAdmin, World } from "./fixtures";

let world: World;
let owner: string;

beforeAll(async () => {
  world = await createWorld();
  owner = await loginAdmin();
});

const summary = async () => (await api().get("/api/dashboard/summary").set(bearer(owner))).body;
const patch = (path: string, body: object = {}) => api().patch(`/api/orders/${path}`).set(bearer(owner)).send(body);
const itemsOf = (orderId: string) => OrderItem.find({ orderId });

async function posToday(orderId: string) {
  const today = (await api().get("/api/pos/today").set(bearer(owner))).body;
  return today.orders.find((o: { _id: string }) => o._id === orderId);
}

/** Moves a dish through the kitchen up to the given step. */
async function cook(orderId: string, name: string, upTo: "preparing" | "ready" | "serve") {
  const item = (await itemsOf(orderId)).find((i) => i.foodName === name)!;
  const steps = ["preparing", "ready", "serve"] as const;
  for (const step of steps.slice(0, steps.indexOf(upTo) + 1)) {
    const res = await patch(`items/${item._id}/${step}`);
    expect(res.status).toBe(200);
  }
}

describe("cancelling a whole order", () => {
  it("marks every dish cancelled whatever the kitchen did, and takes the amount out of today's figures", async () => {
    const before = await summary();
    const id = await counterOrder(owner, [
      { foodItemId: world.food.coffee, quantity: 1 },
      { foodItemId: world.food.dosa, quantity: 1 },
      { foodItemId: world.food.vada, quantity: 2 },
    ]);
    await cook(id, "Masala Dosa", "preparing");
    await cook(id, "Medu Vada", "serve");

    const bill = await api().post(`/api/orders/${id}/bill`).set(bearer(owner)).send({});
    expect(bill.status).toBe(200);
    const billAmount = (await api().get(`/api/orders/${id}`).set(bearer(owner))).body.totals.grandTotal as number;
    expect(billAmount).toBeGreaterThan(0);
    // While it is open the dishes are in the kitchen.
    expect((await summary()).itemsInKitchen).toBeGreaterThan(before.itemsInKitchen);

    expect((await patch(`${id}/cancel`, { reason: "Guest left" })).status).toBe(200);

    // Every dish: waiting, cooking and served ones alike.
    const items = await itemsOf(id);
    expect(items).toHaveLength(3);
    for (const item of items) {
      expect(item.status).toBe("cancelled");
      expect(item.cancelReason).toBe(ORDER_CANCELLED_REASON);
      expect(item.cancelledAt).toBeTruthy();
    }
    const detail = (await api().get(`/api/orders/${id}`).set(bearer(owner))).body;
    expect(detail.order.status).toBe("cancelled");
    expect(detail.items.every((i: { status: string }) => i.status === "cancelled")).toBe(true);

    // The day's figures: no sale, nothing left in the kitchen, and the cancelled bill is told on its own.
    const after = await summary();
    expect(after.salesToday).toBe(before.salesToday);
    expect(after.itemsInKitchen).toBe(before.itemsInKitchen);
    expect(after.cancelledOrdersToday).toBe((before.cancelledOrdersToday ?? 0) + 1);
    expect(after.cancelledAmountToday).toBeCloseTo((before.cancelledAmountToday ?? 0) + billAmount, 2);

    // The POS list shows nothing to collect, what the bill was, and every dish cancelled.
    const row = await posToday(id);
    expect(row).toMatchObject({ status: "cancelled", total: 0, cancelledAmount: billAmount });
    // Counted in plates (the vada line is two): every one of the 4 is cancelled and none is still a dish of the order.
    expect(row.items).toMatchObject({ total: 0, cancelled: 4, unsent: 0, waiting: 0, preparing: 0, ready: 0, served: 0 });

    // One notification for the whole order, not one per dish.
    const alerts = (await api().get("/api/pos/alerts").set(bearer(owner))).body.alerts as { key: string }[];
    expect(alerts.filter((a) => a.key === `cancelled:${id}`)).toHaveLength(1);
    expect(alerts.filter((a) => a.key.startsWith(`cancelled-items:${id}`))).toHaveLength(0);
  });

  it("shows no amount for an order that was never billed either", async () => {
    const id = await counterOrder(owner, [{ foodItemId: world.food.coffee, quantity: 3 }]);
    await cook(id, "Filter Coffee", "ready");
    expect((await patch(`${id}/cancel`, {})).status).toBe(200);

    expect((await itemsOf(id)).every((i) => i.status === "cancelled")).toBe(true);
    expect(await posToday(id)).toMatchObject({ status: "cancelled", total: 0, cancelledAmount: 0 });
  });

  it("keeps the reason a dish was cancelled with on its own, before the order was", async () => {
    const id = await counterOrder(owner, [
      { foodItemId: world.food.coffee, quantity: 1 },
      { foodItemId: world.food.dosa, quantity: 1 },
    ]);
    const coffee = (await itemsOf(id)).find((i) => i.foodName === "Filter Coffee")!;
    expect((await patch(`items/${coffee._id}/cancel`, { reason: "quality" })).status).toBe(200);
    expect((await patch(`${id}/cancel`, {})).status).toBe(200);

    const items = await itemsOf(id);
    expect(items.find((i) => i.foodName === "Filter Coffee")!.cancelReason).toBe("quality");
    expect(items.find((i) => i.foodName === "Masala Dosa")!.cancelReason).toBe(ORDER_CANCELLED_REASON);
  });

  it("keeps listing the dishes on the invoice of a bill that was cancelled", async () => {
    const id = await counterOrder(owner, [{ foodItemId: world.food.dosa, quantity: 2 }]);
    expect((await api().post(`/api/orders/${id}/bill`).set(bearer(owner)).send({})).status).toBe(200);
    expect((await patch(`${id}/cancel`, { reason: "Guest left" })).status).toBe(200);

    // The invoice can still be made (it keeps its number); the helper decides which dishes it lists.
    expect((await api().get(`/api/orders/${id}/invoice/pdf`).set(bearer(owner))).status).toBe(200);

    // The helper itself: an order's cancelled dishes stay on the invoice, any other cancelled dish stays off.
    expect(
      billedItems([
        { status: "cancelled", cancelReason: ORDER_CANCELLED_REASON },
        { status: "cancelled", cancelReason: "refunded" },
        { status: "cancelled", cancelReason: "wrong_item" },
        { status: "served" },
      ])
    ).toHaveLength(3);
  });
});

describe("voiding a paid bill", () => {
  it("cancels its dishes too and takes the sale out of today", async () => {
    const before = await summary();
    const id = await counterOrder(owner, [{ foodItemId: world.food.dosa, quantity: 1 }]);
    await cook(id, "Masala Dosa", "serve");
    expect((await patch(`${id}/pay`, { paymentMethod: "cash" })).status).toBe(200);
    const paid = await summary();
    expect(paid.salesToday).toBeGreaterThan(before.salesToday);
    const amount = paid.salesToday - before.salesToday;

    const voided = await api().post(`/api/orders/${id}/void`).set(bearer(owner)).send({ reason: "Charged the wrong table" });
    expect(voided.status).toBe(200);

    const items = await itemsOf(id);
    expect(items.every((i) => i.status === "cancelled" && i.cancelReason === ORDER_CANCELLED_REASON)).toBe(true);

    const after = await summary();
    expect(after.salesToday).toBeCloseTo(before.salesToday, 2);
    expect(after.cancelledOrdersToday).toBe((before.cancelledOrdersToday ?? 0) + 1);
    expect(after.cancelledAmountToday).toBeCloseTo((before.cancelledAmountToday ?? 0) + amount, 2);
    expect(await posToday(id)).toMatchObject({ status: "cancelled", total: 0, cancelledAmount: expect.closeTo(amount, 2) });
  });
});
