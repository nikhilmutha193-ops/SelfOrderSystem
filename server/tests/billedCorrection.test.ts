import { beforeAll, describe, expect, it } from "vitest";

import AuditLog from "../src/models/AuditLog";
import Coupon from "../src/models/Coupon";
import Order from "../src/models/Order";
import OrderItem from "../src/models/OrderItem";
import Restaurant from "../src/models/Restaurant";
import StockMovement from "../src/models/StockMovement";
import { billedItems } from "../src/utils/billLines";
import { api, bearer, createWorld, loginAdmin, World } from "./fixtures";

// A coffee (100), a dosa (120) and a vada (60) are Rs.280; at 5% tax that is Rs.294 to pay. Without the vada it is
// Rs.220 + 11 tax = Rs.231.
let world: World;
let owner: string;
let manager: string;

beforeAll(async () => {
  world = await createWorld();
  owner = await loginAdmin();
  manager = await loginAdmin("manager", "Manager@123");
  await Coupon.create({
    restaurantId: world.restaurantId,
    code: "MIN250",
    type: "flat",
    value: 25,
    minOrderValue: 250,
    isActive: true,
  });
});

const patch = (path: string, body: object = {}, token = owner) =>
  api().patch(`/api/orders/${path}`).set(bearer(token)).send(body);
const post = (path: string, body: object = {}, token = owner) =>
  api().post(`/api/orders/${path}`).set(bearer(token)).send(body);
const detail = async (orderId: string) => (await api().get(`/api/orders/${orderId}`).set(bearer(owner))).body;
const itemNamed = async (orderId: string, name: string) =>
  (await OrderItem.find({ orderId })).find((i) => i.foodName === name && i.status !== "cancelled")!;

/** A takeaway with a coffee, a dosa and 1 vada sent to the kitchen, the vada served and the bill made. */
async function billedOrder({ vadas = 1, phone, coupon }: { vadas?: number; phone?: string; coupon?: string } = {}) {
  const order = await api()
    .post("/api/orders/takeaway")
    .set(bearer(owner))
    .send({ customerName: "Ravi", ...(phone && { customerPhone: phone }) });
  expect(order.status).toBe(201);
  const orderId: string = order.body._id;
  await post(`${orderId}/items`, {
    items: [
      { foodItemId: world.food.coffee, quantity: 1 },
      { foodItemId: world.food.dosa, quantity: 1 },
      { foodItemId: world.food.vada, quantity: vadas },
    ],
  });
  await post(`${orderId}/kot/print`);
  const vada = await itemNamed(orderId, "Medu Vada");
  for (const step of ["preparing", "ready", "serve"]) expect((await patch(`items/${vada._id}/${step}`)).status).toBe(200);
  if (coupon) expect((await post(`${orderId}/coupon`, { code: coupon })).status).toBe(200);
  const billed = await post(`${orderId}/bill`);
  expect(billed.status).toBe(200);
  return { orderId, invoiceNumber: billed.body.invoiceNumber as string, vadaId: vada._id.toString() };
}

describe("cancelling a dish on a bill that is made but not paid", () => {
  it("cancels a served dish and makes the invoice again, keeping its number", async () => {
    const { orderId, invoiceNumber, vadaId } = await billedOrder();
    expect((await detail(orderId)).totals.grandTotal).toBe(294);

    const res = await patch(`items/${vadaId}/cancel`, { reason: "wrong_item", note: "Guest wanted a dosa" });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      status: "cancelled",
      cancelReason: "wrong_item",
      invoice: { number: invoiceNumber, was: 294, now: 231, couponRemoved: null },
    });

    const after = await detail(orderId);
    expect(after.order).toMatchObject({ status: "billed", invoiceNumber });
    expect(after.order.bill).toMatchObject({ subtotal: 220, grandTotal: 231 });
    expect(after.totals).toMatchObject({ subtotal: 220, grandTotal: 231 });
    const register = await api().get("/api/orders/invoices").set(bearer(owner));
    expect(register.body.find((r: { invoiceNumber: string }) => r.invoiceNumber === invoiceNumber)).toMatchObject({
      grandTotal: 231,
    });

    // Paying needs the new amount, and the dish stays off the invoice.
    const wrong = await patch(`${orderId}/pay`, { payments: [{ method: "cash", amount: 294 }] });
    expect(wrong.status).toBe(400);
    const paid = await patch(`${orderId}/pay`, { payments: [{ method: "cash", amount: 231 }] });
    expect(paid.status).toBe(200);
    expect(paid.body.status).toBe("closed");
    // The dish is cancelled for a wrong item, so the invoice (billedItems) leaves it out.
    const lines = (await api().get(`/api/orders/${orderId}/invoice`).set(bearer(owner))).body.items as {
      foodName: string;
      status: string;
      cancelReason?: string;
    }[];
    const vada = lines.find((l) => l.foodName === "Medu Vada")!;
    expect(billedItems([vada])).toHaveLength(0);
    expect(vada).toMatchObject({ status: "cancelled", cancelReason: "wrong_item" });
  });

  it("is written to the audit log with the old and the new total", async () => {
    const { orderId, vadaId } = await billedOrder();
    await patch(`items/${vadaId}/cancel`, { reason: "quality" });
    const line = await AuditLog.findOne({ action: "orderItem.cancel", summary: /Medu Vada/ }).sort({ createdAt: -1 });
    expect(line!.summary).toContain("total ₹294.00 to ₹231.00");
    expect(line!.summary).toContain("quality");
    expect(orderId).toBeTruthy();
  });

  it("keeps the tax rates the bill was made with", async () => {
    const { orderId, vadaId } = await billedOrder();
    await Restaurant.updateOne(
      { _id: world.restaurantId },
      { $set: { taxRates: [{ name: "GST", percent: 18 }] } }
    );
    try {
      const res = await patch(`items/${vadaId}/cancel`, { reason: "wrong_item" });
      expect(res.status).toBe(200);
      // Still 5% (2.5 + 2.5), not today's 18%.
      expect(res.body.invoice).toMatchObject({ was: 294, now: 231 });
      const taxLines = (await detail(orderId)).totals.taxLines as { name: string; percent: number }[];
      expect(taxLines.map((t) => t.percent)).toEqual([2.5, 2.5]);
    } finally {
      await Restaurant.updateOne(
        { _id: world.restaurantId },
        {
          $set: {
            taxRates: [
              { name: "CGST", percent: 2.5 },
              { name: "SGST", percent: 2.5 },
            ],
          },
        }
      );
    }
  });

  it("cancels some of the plates and keeps the rest on the invoice", async () => {
    const { orderId, vadaId } = await billedOrder({ vadas: 3 });
    // 100 + 120 + 3 x 60 = 400 -> 420 to pay.
    expect((await detail(orderId)).totals.grandTotal).toBe(420);

    const res = await patch(`items/${vadaId}/cancel`, { reason: "guest_changed_mind", quantity: 1 });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ quantity: 1, status: "cancelled", invoice: { was: 420, now: 357 } });

    const vadas = (await OrderItem.find({ orderId, foodName: "Medu Vada" })).sort((a, b) => a.quantity - b.quantity);
    expect(vadas.map((v) => [v.quantity, v.status])).toEqual([
      [1, "cancelled"],
      [2, "served"],
    ]);
    expect((await detail(orderId)).totals).toMatchObject({ subtotal: 340, grandTotal: 357 });
  });

  it("needs a reason for a dish the kitchen has, and won't cancel the only dish", async () => {
    const { orderId, vadaId } = await billedOrder();
    const noReason = await patch(`items/${vadaId}/cancel`);
    expect(noReason.status).toBe(400);
    expect(noReason.body.message).toBe("Choose a reason to cancel a dish on a bill that is already made");
    expect((await detail(orderId)).totals.grandTotal).toBe(294);

    // Cancel two dishes; the last one stays.
    const dosa = await itemNamed(orderId, "Masala Dosa");
    const coffee = await itemNamed(orderId, "Filter Coffee");
    expect((await patch(`items/${vadaId}/cancel`, { reason: "wrong_item" })).status).toBe(200);
    expect((await patch(`items/${dosa._id}/cancel`, { reason: "wrong_item" })).status).toBe(200);
    const last = await patch(`items/${coffee._id}/cancel`, { reason: "wrong_item" });
    expect(last.status).toBe(409);
    expect(last.body.message).toContain("This is the only dish on the bill");
    expect((await detail(orderId)).totals).toMatchObject({ subtotal: 100, grandTotal: 105 });
    expect((await OrderItem.findById(coffee._id))!.status).not.toBe("cancelled");
  });

  it("writes off a served dish's food, like any dish the kitchen had", async () => {
    const batter = await api()
      .post("/api/inventory/items")
      .set(bearer(owner))
      .send({ name: "Dosa batter", unit: "g", purchaseUnit: "kg", purchaseFactor: 1000 });
    expect(batter.status).toBe(201);
    await api()
      .post("/api/inventory/movements")
      .set(bearer(owner))
      .send({ stockItemId: batter.body._id, type: "opening", quantity: 5000, unitCost: 0.08 });
    const recipe = await api()
      .put(`/api/inventory/recipes/${world.food.dosa}`)
      .set(bearer(owner))
      .send({ lines: [{ stockItemId: batter.body._id, quantity: 200, key: true }] });
    expect(recipe.status).toBe(200);

    const { orderId } = await billedOrder();
    const dosa = await itemNamed(orderId, "Masala Dosa");
    for (const step of ["preparing", "ready", "serve"]) expect((await patch(`items/${dosa._id}/${step}`)).status).toBe(200);
    const onHand = async () =>
      (await api().get("/api/inventory/items").set(bearer(owner))).body.find(
        (i: { name: string }) => i.name === "Dosa batter"
      ).onHand;
    expect(await onHand()).toBe(4800);

    expect((await patch(`items/${dosa._id}/cancel`, { reason: "wrong_item" })).status).toBe(200);
    // Cooked and served: the batter is not put back, it is written off.
    expect(await onHand()).toBe(4800);
    expect(await StockMovement.countDocuments({ orderItemId: dosa._id, type: "wastage" })).toBe(1);
  });
});

describe("a coupon on a bill that loses a dish", () => {
  it("follows the new total of a percent coupon", async () => {
    const { orderId, vadaId } = await billedOrder({ phone: "9845012401", coupon: "SAVE10" });
    // 280 - 28 = 252 + 12.60 tax = 264.60 -> 265.
    expect((await detail(orderId)).totals).toMatchObject({ discount: 28, grandTotal: 265 });
    const res = await patch(`items/${vadaId}/cancel`, { reason: "wrong_item" });
    expect(res.status).toBe(200);
    // 220 - 22 = 198 + 9.90 = 207.90 -> 208.
    expect(res.body.invoice).toMatchObject({ was: 265, now: 208, couponRemoved: null });
    expect((await detail(orderId)).totals).toMatchObject({ discount: 22, grandTotal: 208 });
  });

  it("is taken off, and its use given back, when the bill falls below its minimum order", async () => {
    const { orderId, vadaId } = await billedOrder({ phone: "9845012402", coupon: "MIN250" });
    const usedWith = (await Coupon.findOne({ code: "MIN250" }))!.usedCount;
    expect((await detail(orderId)).totals).toMatchObject({ discount: 25, grandTotal: 268 });

    const res = await patch(`items/${vadaId}/cancel`, { reason: "wrong_item" });
    expect(res.status).toBe(200);
    expect(res.body.invoice).toMatchObject({ was: 268, now: 231, couponRemoved: "MIN250" });
    expect((await Coupon.findOne({ code: "MIN250" }))!.usedCount).toBe(usedWith - 1);
    const order = await Order.findById(orderId);
    expect(order!.couponCode ?? null).toBeNull();
    expect(order!.discountAmount).toBe(0);
    expect((await detail(orderId)).totals).toMatchObject({ discount: 0, grandTotal: 231 });
  });
});

describe("who can do it, and when", () => {
  it("lets a login with Orders access do it, but not on a paid bill", async () => {
    const { orderId, vadaId } = await billedOrder();
    expect((await patch(`items/${vadaId}/cancel`, { reason: "wrong_item" }, manager)).status).toBe(200);

    expect((await patch(`${orderId}/pay`, { paymentMethod: "cash" })).status).toBe(200);
    const dosa = await itemNamed(orderId, "Masala Dosa");
    const paid = await patch(`items/${dosa._id}/cancel`, { reason: "wrong_item" });
    expect(paid.status).toBe(409);
    expect(paid.body.message).toBe("This bill is already paid. Void it instead.");
  });
});

describe("a reopened bill takes dishes and loses wrong ones, then the invoice is made again", () => {
  it("adds the right dish, cancels the wrong served one and updates the same invoice", async () => {
    const { orderId, invoiceNumber, vadaId } = await billedOrder();

    const reopened = await post(`${orderId}/reopen`, { reason: "Wrong dish served" }, manager);
    expect(reopened.status).toBe(200);
    expect(reopened.body).toMatchObject({ status: "open", invoiceNumber });

    // The wrong, already served dish goes, the right one is added and sent.
    expect((await patch(`items/${vadaId}/cancel`, { reason: "wrong_item" })).status).toBe(200);
    await post(`${orderId}/items`, { items: [{ foodItemId: world.food.coffee, quantity: 1 }] });
    await post(`${orderId}/kot/print`);

    const again = await post(`${orderId}/bill`);
    expect(again.status).toBe(200);
    expect(again.body.invoiceNumber).toBe(invoiceNumber);
    // Coffee 100 + dosa 120 + a second coffee 100 = 320 -> 336.
    expect(again.body.bill).toMatchObject({ subtotal: 320, grandTotal: 336 });

    const audit = await AuditLog.find({ summary: new RegExp(invoiceNumber.replace(/\//g, "\\/")) }).sort({ createdAt: 1 });
    expect(audit.map((a) => a.action)).toEqual(expect.arrayContaining(["order.reopen", "order.bill"]));
    expect(audit.find((a) => a.action === "order.reopen")!.summary).toContain("(was ₹294.00)");
    const bills = audit.filter((a) => a.action === "order.bill");
    expect(bills[0].summary).toContain("Generated bill");
    expect(bills[bills.length - 1].summary).toContain(`Updated invoice ${invoiceNumber}`);

    const paid = await patch(`${orderId}/pay`, { payments: [{ method: "cash", amount: 336 }] });
    expect(paid.status).toBe(200);
  });
});

describe("after the day is closed", () => {
  it("after the day is closed only the owner can do it", async () => {
    const { orderId, vadaId } = await billedOrder();
    const closed = await api().post("/api/day-close").set(bearer(owner)).send({ carryForward: true });
    expect(closed.status).toBe(200);

    const refused = await patch(`items/${vadaId}/cancel`, { reason: "wrong_item" }, manager);
    expect(refused.status).toBe(409);
    expect(refused.body.message).toContain("is closed. Only the owner can cancel dishes on its bills.");
    expect((await detail(orderId)).totals.grandTotal).toBe(294);
    expect((await OrderItem.findById(vadaId))!.status).toBe("served");

    expect((await patch(`items/${vadaId}/cancel`, { reason: "wrong_item" })).status).toBe(200);
  });
});
