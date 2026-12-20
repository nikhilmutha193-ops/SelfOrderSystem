import { beforeAll, describe, expect, it } from "vitest";

import Order from "../src/models/Order";
import OrderItem from "../src/models/OrderItem";
import Restaurant from "../src/models/Restaurant";
import { renderBill } from "../src/modules/printing/printing.render";
import { totalsForOrder } from "../src/modules/orders/orders.billing";
import { decodeEscPos } from "../src/utils/escposPreview";
import { api, bearer, counterOrder, createWorld, loginAdmin, World } from "./fixtures";

// Dosa is Rs.120 and the tax is 5%, so one dosa is Rs.126 to pay; a vada is Rs.60 (Rs.63 to pay).
let world: World;
let owner: string;
let manager: string;

beforeAll(async () => {
  world = await createWorld();
  owner = await loginAdmin();
  manager = await loginAdmin("manager", "Manager@123");
});

const detail = async (orderId: string) => (await api().get(`/api/orders/${orderId}`).set(bearer(owner))).body;
const adjust = (orderId: string, body: object, token = owner) =>
  api().put(`/api/orders/${orderId}/adjustment`).set(bearer(token)).send(body);
const dosa = (name = "Walk-in") => counterOrder(owner, [{ foodItemId: world.food.dosa, quantity: 1 }], name);

describe("adding and taking off an amount by hand", () => {
  it("moves the amount to pay by exactly that much and leaves the tax alone", async () => {
    const orderId = await dosa();
    expect((await detail(orderId)).totals).toMatchObject({ taxableAmount: 120, adjustment: 0, grandTotal: 126 });

    const added = await adjust(orderId, { amount: 50, reason: "Extra packing" });
    expect(added.status).toBe(200);
    expect(added.body.adjustment).toMatchObject({ amount: 50, reason: "Extra packing" });
    const plus = (await detail(orderId)).totals;
    expect(plus).toMatchObject({ taxableAmount: 120, adjustment: 50, grandTotal: 176, roundOff: 0 });
    expect(plus.taxLines.map((t: { amount: number }) => t.amount)).toEqual([3, 3]);

    // Setting it again replaces it rather than adding to it.
    expect((await adjust(orderId, { amount: -30, reason: "Slow service" })).status).toBe(200);
    expect((await detail(orderId)).totals).toMatchObject({ taxableAmount: 120, adjustment: -30, grandTotal: 96 });
  });

  it("is saved on the bill, paid at the corrected amount and shown on the invoice register", async () => {
    const orderId = await dosa();
    await adjust(orderId, { amount: -26, reason: "Regular guest" });
    const billed = await api().post(`/api/orders/${orderId}/bill`).set(bearer(owner)).send({});
    expect(billed.status).toBe(200);
    expect(billed.body.bill).toMatchObject({ adjustment: -26, grandTotal: 100, taxableAmount: 120 });

    const wrong = await api().patch(`/api/orders/${orderId}/pay`).set(bearer(owner)).send({ payments: [{ method: "cash", amount: 126 }] });
    expect(wrong.status).toBe(400);
    const paid = await api().patch(`/api/orders/${orderId}/pay`).set(bearer(owner)).send({ payments: [{ method: "cash", amount: 100 }] });
    expect(paid.status).toBe(200);
    expect(paid.body.status).toBe("closed");

    const register = await api().get("/api/orders/invoices").set(bearer(owner));
    const row = register.body.find((r: { invoiceNumber: string }) => r.invoiceNumber === billed.body.invoiceNumber);
    expect(row).toMatchObject({ grandTotal: 100 });

    // Once it is paid there is nothing left to correct.
    const late = await adjust(orderId, { amount: -10, reason: "Too late" });
    expect(late.status).toBe(409);
    expect(late.body.message).toBe("Only an unpaid order can be adjusted.");
    expect((await api().delete(`/api/orders/${orderId}/adjustment`).set(bearer(owner))).status).toBe(409);
  });

  it("can be changed on a billed bill before it is paid, keeping the invoice number", async () => {
    const orderId = await dosa("Right at the till");
    const billed = await api().post(`/api/orders/${orderId}/bill`).set(bearer(owner)).send({});
    expect(billed.body.bill).toMatchObject({ adjustment: 0, grandTotal: 126 });

    const added = await adjust(orderId, { amount: -26, reason: "Round figure" });
    expect(added.status).toBe(200);
    expect(added.body).toMatchObject({ status: "billed", invoiceNumber: billed.body.invoiceNumber });
    expect(added.body.bill).toMatchObject({ adjustment: -26, grandTotal: 100, taxableAmount: 120, roundOff: 0 });
    expect((await detail(orderId)).totals).toMatchObject({ adjustment: -26, grandTotal: 100 });

    // Changing it again starts from the bill without the adjustment, not on top of it.
    expect((await adjust(orderId, { amount: 14, reason: "Packing" })).body.bill).toMatchObject({ adjustment: 14, grandTotal: 140 });
    // The most that can come off is what the bill comes to without the adjustment.
    expect((await adjust(orderId, { amount: -127, reason: "Too much" })).status).toBe(400);

    const removed = await api().delete(`/api/orders/${orderId}/adjustment`).set(bearer(owner));
    expect(removed.status).toBe(200);
    expect(removed.body.bill).toMatchObject({ adjustment: 0, grandTotal: 126 });
    expect((await Order.findById(orderId))!.adjustment ?? null).toBeNull();

    // The staff discount limit applies on a billed bill too.
    expect((await adjust(orderId, { amount: -20, reason: "Regular guest" }, manager)).status).toBe(403);
    expect((await adjust(orderId, { amount: -12, reason: "Regular guest" }, manager)).status).toBe(200);
    const pay = await api().patch(`/api/orders/${orderId}/pay`).set(bearer(owner)).send({ payments: [{ method: "cash", amount: 114 }] });
    expect(pay.status).toBe(200);
  });

  it("is kept when the bill is reopened and can be changed then", async () => {
    const orderId = await dosa();
    await adjust(orderId, { amount: 20, reason: "Cake cutting" });
    await api().post(`/api/orders/${orderId}/bill`).set(bearer(owner)).send({});
    expect((await api().post(`/api/orders/${orderId}/reopen`).set(bearer(owner)).send({ reason: "Fix the bill" })).status).toBe(200);
    expect((await detail(orderId)).totals).toMatchObject({ adjustment: 20, grandTotal: 146 });
    expect((await adjust(orderId, { amount: 10, reason: "Cake cutting, smaller" })).status).toBe(200);
    expect((await detail(orderId)).totals).toMatchObject({ adjustment: 10, grandTotal: 136 });
  });

  it("can be removed, and writes both changes to the audit log", async () => {
    const orderId = await dosa("Audit me");
    await adjust(orderId, { amount: -6, reason: "Short on change" });
    const removed = await api().delete(`/api/orders/${orderId}/adjustment`).set(bearer(owner));
    expect(removed.status).toBe(200);
    expect(removed.body.adjustment).toBeNull();
    expect((await detail(orderId)).totals).toMatchObject({ adjustment: 0, grandTotal: 126 });

    const audit = await api().get("/api/audit").set(bearer(owner));
    const text = JSON.stringify(audit.body.entries);
    expect(text).toContain("Took off ₹6");
    expect(text).toContain("Short on change");
    expect(text).toContain("Removed the -₹6 adjustment");
  });
});

describe("what is refused", () => {
  it("needs a whole, non-zero amount and a reason", async () => {
    const orderId = await dosa();
    expect((await adjust(orderId, { amount: 0, reason: "Nothing" })).status).toBe(400);
    expect((await adjust(orderId, { amount: 10.5, reason: "Paise" })).body.message).toBe("Enter a whole number of rupees");
    expect((await adjust(orderId, { amount: 10 })).status).toBe(400);
    expect((await adjust(orderId, { amount: 10, reason: "no" })).status).toBe(400);
    expect((await adjust(orderId, { amount: 500000, reason: "Too much" })).status).toBe(400);
    expect((await adjust(orderId, { reason: "No amount" })).status).toBe(400);
  });

  it("can't take off more than the bill, or adjust an empty one", async () => {
    const orderId = await dosa();
    const tooMuch = await adjust(orderId, { amount: -127, reason: "Free meal" });
    expect(tooMuch.status).toBe(400);
    expect(tooMuch.body.message).toBe("You can't take off more than the bill: ₹126");
    expect((await adjust(orderId, { amount: -126, reason: "Free meal" })).status).toBe(200);
    expect((await detail(orderId)).totals.grandTotal).toBe(0);

    const empty = await api().post("/api/orders/takeaway").set(bearer(owner)).send({ customerName: "Nothing yet" });
    const none = await adjust(empty.body._id, { amount: 10, reason: "Nothing on it" });
    expect(none.status).toBe(409);
    expect(none.body.message).toBe("Add items before adjusting the bill");
  });

  it("keeps the total from going below zero when items are cancelled afterwards", async () => {
    const orderId = await counterOrder(
      owner,
      [
        { foodItemId: world.food.dosa, quantity: 1 },
        { foodItemId: world.food.vada, quantity: 1 },
      ],
      "Shrinking bill",
      { sendToKitchen: false }
    );
    expect((await adjust(orderId, { amount: -150, reason: "Settling a dispute" })).status).toBe(200);
    const items = (await detail(orderId)).items as { _id: string; foodName: string }[];
    const vada = items.find((i) => i.foodName === "Medu Vada")!;
    expect((await api().patch(`/api/orders/items/${vada._id}/cancel`).set(bearer(owner)).send({})).status).toBe(200);
    // The bill is now Rs.126, so only Rs.126 comes off, and the total stops at zero.
    expect((await detail(orderId)).totals).toMatchObject({ adjustment: -126, grandTotal: 0 });
  });

  it("holds staff to their discount limit, counting the manual discount already given", async () => {
    const orderId = await dosa("Limit test");
    const over = await adjust(orderId, { amount: -20, reason: "Regular guest" }, manager);
    expect(over.status).toBe(403);
    expect(over.body.message).toBe(
      "Your discount limit is 10% of the bill, counting any discount already given. Ask the owner to take off more."
    );
    // 10% of Rs.120 is Rs.12; adding money is not limited.
    expect((await adjust(orderId, { amount: -12, reason: "Regular guest" }, manager)).status).toBe(200);
    expect((await adjust(orderId, { amount: 500, reason: "Private dining" }, manager)).status).toBe(200);

    // A 5% discount (Rs.6) already uses half of it.
    await api().put(`/api/orders/${orderId}/discount`).set(bearer(manager)).send({ type: "percent", value: 5, reason: "Regular guest" });
    expect((await adjust(orderId, { amount: -7, reason: "More" }, manager)).status).toBe(403);
    expect((await adjust(orderId, { amount: -6, reason: "More" }, manager)).status).toBe(200);
    // The owner has no limit.
    expect((await adjust(orderId, { amount: -60, reason: "Birthday" })).status).toBe(200);
  });

  it("needs the Orders permission and a login", async () => {
    const orderId = await dosa();
    expect((await api().put(`/api/orders/${orderId}/adjustment`).send({ amount: 5, reason: "No login" })).status).toBe(401);
    const chef = await api().post("/api/auth/chef/login").send({ username: "chef1", password: "Chef@123" });
    expect((await adjust(orderId, { amount: 5, reason: "A chef" }, chef.body.token)).status).toBe(403);
  });
});

describe("where the adjustment shows", () => {
  let orderId: string;
  let invoiceNumber: string;

  beforeAll(async () => {
    orderId = await dosa("Shown everywhere");
    await adjust(orderId, { amount: -26, reason: "Regular guest" });
    const billed = await api().post(`/api/orders/${orderId}/bill`).set(bearer(owner)).send({});
    invoiceNumber = billed.body.invoiceNumber;
    await api().patch(`/api/orders/${orderId}/pay`).set(bearer(owner)).send({ paymentMethod: "cash" });
  });

  it("prints on the thermal bill whatever the layout hides", async () => {
    const order = (await Order.findById(orderId))!;
    const restaurant = (await Restaurant.findById(world.restaurantId))!;
    const items = await OrderItem.find({ orderId });
    const totals = totalsForOrder(order, items, restaurant);
    expect(totals).toMatchObject({ adjustment: -26, grandTotal: 100 });
    const lines = decodeEscPos(
      renderBill({ restaurant, order, orderLabel: "Shown everywhere", items, totals, paperWidth: 80 })
    ) as { kind: string; runs?: { text: string }[] }[];
    const text = lines.filter((l) => l.kind === "text").map((l) => (l.runs ?? []).map((r) => r.text).join(""));
    const adjustmentLine = text.find((t) => t.startsWith("Adjustment"));
    expect(adjustmentLine).toMatch(/Adjustment\s+-26\.00$/);
    expect(text.find((t) => t.startsWith("Grand Total"))).toMatch(/Rs\.100\.00$/);
  });

  it("is in the public bill and the invoice PDF still renders", async () => {
    const shared = await api().post(`/api/bills/${orderId}/share`).set({ ...bearer(owner), Origin: "https://kaffi.example" });
    const token = shared.body.url.split("/bill/")[1];
    const pub = await api().get(`/api/bills/public/${token}`);
    expect(pub.status).toBe(200);
    expect(pub.body.totals).toMatchObject({ adjustment: -26, grandTotal: 100 });
    expect((await api().get(`/api/bills/public/${token}/pdf`)).status).toBe(200);
  });

  it("is a column of its own in the GST report, so invoice value still adds up", async () => {
    const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
    const report = await api().get(`/api/gst/report?from=${day(-1)}&to=${day(1)}`).set(bearer(owner));
    expect(report.status).toBe(200);
    const row = report.body.invoices.find((r: { invoiceNumber: string }) => r.invoiceNumber === invoiceNumber);
    expect(row).toMatchObject({ taxableValue: 120, gst: 6, roundOff: 0, adjustment: -26, grandTotal: 100 });
    const s = report.body.summary;
    expect(s.adjustment).toBeLessThan(0);
    expect(Math.round((s.taxableValue + s.gst + s.roundOff + s.adjustment) * 100) / 100).toBe(s.invoiceValue);
  });

  it("is in the day report totals", async () => {
    const preview = await api().get("/api/day-close/preview").set(bearer(owner));
    expect(preview.status).toBe(200);
    const t = preview.body.totals;
    expect(t.adjustment).toBeLessThan(0);
    expect(Math.round((t.taxable + t.tax + t.roundOff + t.adjustment) * 100) / 100).toBe(t.net);
  });
});
