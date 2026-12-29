import { beforeAll, describe, expect, it } from "vitest";

import Coupon from "../src/models/Coupon";
import CouponRedemption from "../src/models/CouponRedemption";
import Order from "../src/models/Order";
import Restaurant from "../src/models/Restaurant";
import { api, bearer, createWorld, loginAdmin, seatTable, World } from "./fixtures";

// Two dosas are Rs.240; at 5% tax that is Rs.252 to pay. SAVE10 takes 10% off the dishes: 216 + 10.80 tax = 226.80,
// rounded to Rs.227. FLAT20 takes Rs.20 off: 220 + 11 tax = Rs.231.
let world: World;
let owner: string;

beforeAll(async () => {
  world = await createWorld();
  owner = await loginAdmin();
  await Coupon.create({ restaurantId: world.restaurantId, code: "FLAT20", type: "flat", value: 20, minOrderValue: 0, isActive: true });
});

/** A billed, unpaid takeaway of two dosas with the customer's mobile number on it (a coupon needs one). */
async function billedOrder(phone = "9845012345") {
  const order = await api().post("/api/orders/takeaway").set(bearer(owner)).send({ customerName: "Ravi", customerPhone: phone });
  expect(order.status).toBe(201);
  const orderId: string = order.body._id;
  await api().post(`/api/orders/${orderId}/items`).set(bearer(owner)).send({ items: [{ foodItemId: world.food.dosa, quantity: 2 }] });
  await api().post(`/api/orders/${orderId}/kot/print`).set(bearer(owner));
  const billed = await api().post(`/api/orders/${orderId}/bill`).set(bearer(owner)).send({});
  expect(billed.status).toBe(200);
  return { orderId, invoiceNumber: billed.body.invoiceNumber as string };
}

const apply = (orderId: string, code: string, token = owner) =>
  api().post(`/api/orders/${orderId}/coupon`).set(bearer(token)).send({ code });
const remove = (orderId: string, token = owner) => api().delete(`/api/orders/${orderId}/coupon`).set(bearer(token));
const used = async (code: string) => (await Coupon.findOne({ code }))!.usedCount;
const detail = async (orderId: string) => (await api().get(`/api/orders/${orderId}`).set(bearer(owner))).body;

describe("a coupon on a bill that is made but not paid", () => {
  it("is applied to the bill, keeping its invoice number, and counted as used", async () => {
    const { orderId, invoiceNumber } = await billedOrder();
    expect((await detail(orderId)).totals.grandTotal).toBe(252);
    const before = await used("SAVE10");

    const res = await apply(orderId, " save10 ");
    expect(res.status).toBe(200);
    expect(res.body.order).toMatchObject({ status: "billed", invoiceNumber, couponCode: "SAVE10" });
    expect(res.body.totals).toMatchObject({ subtotal: 240, discount: 24, grandTotal: 227 });
    expect(res.body.order.bill).toMatchObject({ couponCode: "SAVE10", grandTotal: 227 });
    expect(await used("SAVE10")).toBe(before + 1);

    // The bill the guest and the cashier read now says the new total.
    expect((await detail(orderId)).totals).toMatchObject({ discount: 24, grandTotal: 227 });
    const register = await api().get("/api/orders/invoices").set(bearer(owner));
    expect(register.body.find((r: { invoiceNumber: string }) => r.invoiceNumber === invoiceNumber)).toMatchObject({ grandTotal: 227 });

    // Paying needs the new amount, not the old one.
    const wrong = await api().patch(`/api/orders/${orderId}/pay`).set(bearer(owner)).send({ payments: [{ method: "cash", amount: 252 }] });
    expect(wrong.status).toBe(400);
    const paid = await api().patch(`/api/orders/${orderId}/pay`).set(bearer(owner)).send({ payments: [{ method: "cash", amount: 227 }] });
    expect(paid.status).toBe(200);
    expect(paid.body.status).toBe("closed");
  });

  it("can be replaced by another coupon, which gives the first one's use back", async () => {
    const { orderId, invoiceNumber } = await billedOrder("9845012346");
    await apply(orderId, "SAVE10");
    const save10 = await used("SAVE10");
    const flat20 = await used("FLAT20");

    const res = await apply(orderId, "FLAT20");
    expect(res.status).toBe(200);
    expect(res.body.order).toMatchObject({ invoiceNumber, couponCode: "FLAT20" });
    expect(res.body.totals).toMatchObject({ discount: 20, grandTotal: 231 });
    expect(await used("SAVE10")).toBe(save10 - 1);
    expect(await used("FLAT20")).toBe(flat20 + 1);
    // One redemption for this order, not one per coupon it ever had.
    expect(await CouponRedemption.countDocuments({ orderId })).toBe(1);

    // Applying the one it already has changes nothing.
    const same = await apply(orderId, "flat20");
    expect(same.status).toBe(200);
    expect(await used("FLAT20")).toBe(flat20 + 1);
  });

  it("can be taken off again, back to the full amount", async () => {
    const { orderId, invoiceNumber } = await billedOrder("9845012347");
    await apply(orderId, "SAVE10");
    const before = await used("SAVE10");

    const res = await remove(orderId);
    expect(res.status).toBe(200);
    expect(res.body.order).toMatchObject({ status: "billed", invoiceNumber });
    expect(res.body.order.couponCode ?? null).toBeNull();
    expect(res.body.totals).toMatchObject({ discount: 0, grandTotal: 252 });
    expect(await used("SAVE10")).toBe(before - 1);
    expect((await Order.findById(orderId))!.couponCode ?? null).toBeNull();
    expect((await Order.findById(orderId))!.bill?.grandTotal).toBe(252);

    // Taking off a coupon that is not there is a plain no-op, not an error.
    expect((await remove(orderId)).status).toBe(200);
  });

  it("keeps the tax rates and service charge the invoice was made with", async () => {
    const { orderId } = await billedOrder("9845012348");
    // The owner changes the tax afterwards; the invoice that was already made must not follow it.
    await Restaurant.updateOne(
      { _id: world.restaurantId },
      { taxRates: [{ name: "GST", percent: 18 }] }
    );
    try {
      const res = await apply(orderId, "SAVE10");
      expect(res.status).toBe(200);
      expect(res.body.order.bill.taxLines.map((t: { percent: number }) => t.percent)).toEqual([2.5, 2.5]);
      expect(res.body.totals.grandTotal).toBe(227);
    } finally {
      await Restaurant.updateOne(
        { _id: world.restaurantId },
        { taxRates: [{ name: "CGST", percent: 2.5 }, { name: "SGST", percent: 2.5 }] }
      );
    }
  });

  it("writes the change to the audit log", async () => {
    const { orderId, invoiceNumber } = await billedOrder("9845012349");
    await apply(orderId, "SAVE10");
    await remove(orderId);
    const audit = await api().get("/api/audit").set(bearer(owner));
    const text = JSON.stringify(audit.body.entries);
    expect(text).toContain(`Applied coupon SAVE10 on bill ${invoiceNumber}`);
    expect(text).toContain(`Removed coupon SAVE10 from bill ${invoiceNumber}`);
  });
});

describe("what is refused on a bill", () => {
  it("an invalid, expired or used-up coupon leaves the bill as it was", async () => {
    const { orderId } = await billedOrder("9845012350");
    await apply(orderId, "SAVE10");
    const save10 = await used("SAVE10");

    const unknown = await apply(orderId, "NOPE");
    expect(unknown.status).toBe(404);
    expect(unknown.body.message).toBe("Invalid coupon code");
    const below = await apply(orderId, "BIG50");
    expect(below.status).toBe(400);

    await Coupon.create({ restaurantId: world.restaurantId, code: "ONCE", type: "flat", value: 5, minOrderValue: 0, isActive: true, usageLimit: 1, usedCount: 1 });
    const gone = await apply(orderId, "ONCE");
    expect(gone.status).toBe(400);
    expect(gone.body.message).toBe("This coupon has reached its usage limit");

    // Still on SAVE10, still the same invoice, nothing given back by mistake.
    const now = await Order.findById(orderId);
    expect(now!.couponCode).toBe("SAVE10");
    expect(now!.bill?.grandTotal).toBe(227);
    expect(await used("SAVE10")).toBe(save10);
  });

  it("needs the customer's mobile number, like on an open order", async () => {
    const order = await api().post("/api/orders/takeaway").set(bearer(owner)).send({ customerName: "No phone" });
    const orderId: string = order.body._id;
    await api().post(`/api/orders/${orderId}/items`).set(bearer(owner)).send({ items: [{ foodItemId: world.food.dosa, quantity: 1 }] });
    await api().post(`/api/orders/${orderId}/kot/print`).set(bearer(owner));
    await api().post(`/api/orders/${orderId}/bill`).set(bearer(owner)).send({});
    const res = await apply(orderId, "SAVE10");
    expect(res.status).toBe(400);
    expect(res.body.message).toBe("Add a mobile number to this order before applying this coupon");
  });

  it("staff can add the mobile number on the made bill, and the coupon then works", async () => {
    const order = await api().post("/api/orders/takeaway").set(bearer(owner)).send({ customerName: "Walk-in" });
    const orderId: string = order.body._id;
    await api().post(`/api/orders/${orderId}/items`).set(bearer(owner)).send({ items: [{ foodItemId: world.food.dosa, quantity: 2 }] });
    await api().post(`/api/orders/${orderId}/kot/print`).set(bearer(owner));
    await api().post(`/api/orders/${orderId}/bill`).set(bearer(owner)).send({});
    expect((await apply(orderId, "SAVE10")).status).toBe(400);

    const saved = await api().patch(`/api/orders/${orderId}/customer`).set(bearer(owner)).send({ customerPhone: "9845012370", customerName: "Guest K7M2" });
    expect(saved.status).toBe(200);
    expect(saved.body).toMatchObject({ status: "billed", customerPhone: "9845012370", customerName: "Guest K7M2" });
    expect((await apply(orderId, "SAVE10")).body.totals.grandTotal).toBe(227);
  });

  it("a guest cannot change the details on a bill the staff made", async () => {
    const guest = await seatTable(2, "Asha");
    await api().post(`/api/orders/${guest.orderId}/items`).set(bearer(guest.token)).send({ items: [{ foodItemId: world.food.dosa, quantity: 1 }] });
    await api().post(`/api/orders/${guest.orderId}/kot/print`).set(bearer(owner));
    await api().post(`/api/orders/${guest.orderId}/bill`).set(bearer(owner)).send({});
    const res = await api().patch(`/api/orders/${guest.orderId}/customer`).set(bearer(guest.token)).send({ customerPhone: "9845012371" });
    expect(res.status).toBe(409);
    expect(res.body.message).toBe("This order is no longer open");
  });

  it("a guest cannot change the coupon on a bill the staff made", async () => {
    const guest = await seatTable(1, "Asha");
    await api().post(`/api/orders/${guest.orderId}/items`).set(bearer(guest.token)).send({ items: [{ foodItemId: world.food.dosa, quantity: 1 }] });
    await api().post(`/api/orders/${guest.orderId}/kot/print`).set(bearer(owner));
    expect((await api().post(`/api/orders/${guest.orderId}/bill`).set(bearer(owner)).send({})).status).toBe(200);
    expect((await apply(guest.orderId, "SAVE10", guest.token)).status).toBe(403);
    expect((await remove(guest.orderId, guest.token)).status).toBe(403);
    expect((await Order.findById(guest.orderId))!.couponCode ?? null).toBeNull();
  });

  it("a paid bill keeps what was paid", async () => {
    const { orderId } = await billedOrder("9845012351");
    const paid = await api().patch(`/api/orders/${orderId}/pay`).set(bearer(owner)).send({ paymentMethod: "cash" });
    expect(paid.status).toBe(200);
    expect((await apply(orderId, "SAVE10")).status).toBe(409);
    expect((await remove(orderId)).status).toBe(409);
    expect((await Order.findById(orderId))!.bill?.grandTotal).toBe(252);
  });

  it("a coupon on an open order works as before", async () => {
    const order = await api().post("/api/orders/takeaway").set(bearer(owner)).send({ customerName: "Open", customerPhone: "9845012352" });
    const orderId: string = order.body._id;
    await api().post(`/api/orders/${orderId}/items`).set(bearer(owner)).send({ items: [{ foodItemId: world.food.dosa, quantity: 2 }] });
    const before = await used("SAVE10");
    expect((await apply(orderId, "SAVE10")).body.totals.grandTotal).toBe(227);
    // Only counted once the bill is made.
    expect(await used("SAVE10")).toBe(before);
    await api().post(`/api/orders/${orderId}/kot/print`).set(bearer(owner));
    expect((await api().post(`/api/orders/${orderId}/bill`).set(bearer(owner)).send({})).status).toBe(200);
    expect(await used("SAVE10")).toBe(before + 1);
  });
});

describe("after the day is closed", () => {
  it("only the owner can change the coupon on that day's unpaid bills", async () => {
    const manager = await loginAdmin("manager", "Manager@123");
    const { orderId } = await billedOrder("9845012360");
    const closed = await api().post("/api/day-close").set(bearer(owner)).send({ carryForward: true });
    expect(closed.status).toBe(200);

    const refused = await apply(orderId, "SAVE10", manager);
    expect(refused.status).toBe(409);
    expect(refused.body.message).toContain("is closed. Only the owner can change the coupon on its bills.");
    expect((await Order.findById(orderId))!.couponCode ?? null).toBeNull();

    expect((await apply(orderId, "SAVE10")).status).toBe(200);

    // The guest details on that day's unpaid bills are the owner's to change too.
    const details = { customerPhone: "9845012361" };
    const detailsRefused = await api().patch(`/api/orders/${orderId}/customer`).set(bearer(manager)).send(details);
    expect(detailsRefused.status).toBe(409);
    expect(detailsRefused.body.message).toContain("Only the owner can change the guest details on its bills.");
    expect((await api().patch(`/api/orders/${orderId}/customer`).set(bearer(owner)).send(details)).status).toBe(200);
  });
});
