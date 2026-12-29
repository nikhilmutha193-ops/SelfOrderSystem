import { beforeAll, describe, expect, it } from "vitest";

import Order from "../src/models/Order";
import OrderItem from "../src/models/OrderItem";
import Restaurant from "../src/models/Restaurant";
import { renderBill } from "../src/modules/printing/printing.render";
import { totalsForOrder } from "../src/modules/orders/orders.billing";
import { decodeEscPos } from "../src/utils/escposPreview";
import { api, bearer, counterOrder, createWorld, loginAdmin, World } from "./fixtures";

// Dosa is Rs.120 and the tax is 5% (2.5% + 2.5%), so one dosa is Rs.126 to pay; a vada is Rs.60 (Rs.63 to pay).
// An adjustment is part of the taxable value, so GST is worked out on it.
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

describe("adding and taking off an amount by hand, before GST", () => {
  it("is part of the taxable value, so GST is worked out on it", async () => {
    const orderId = await dosa();
    expect((await detail(orderId)).totals).toMatchObject({ taxableAmount: 120, adjustment: 0, grandTotal: 126 });

    const added = await adjust(orderId, { amount: 40, label: "Corkage", reason: "Two bottles" });
    expect(added.status).toBe(200);
    expect(added.body.adjustment).toMatchObject({ amount: 40, label: "Corkage", reason: "Two bottles", beforeTax: true });
    const plus = (await detail(orderId)).totals;
    expect(plus).toMatchObject({
      taxableAmount: 160,
      adjustment: 40,
      adjustmentLabel: "Corkage",
      adjustmentBeforeTax: true,
      grandTotal: 168,
      roundOff: 0,
    });
    expect(plus.taxLines.map((t: { amount: number }) => t.amount)).toEqual([4, 4]);

    // Setting it again replaces it rather than adding to it; the note is optional.
    expect((await adjust(orderId, { amount: -20, label: "Special discount" })).status).toBe(200);
    expect((await detail(orderId)).totals).toMatchObject({
      taxableAmount: 100,
      adjustment: -20,
      adjustmentLabel: "Special discount",
      grandTotal: 105,
    });
  });

  it("is saved on the bill, paid at the corrected amount and shown on the invoice register", async () => {
    const orderId = await dosa();
    await adjust(orderId, { amount: -20, label: "Regular guest" });
    const billed = await api().post(`/api/orders/${orderId}/bill`).set(bearer(owner)).send({});
    expect(billed.status).toBe(200);
    expect(billed.body.bill).toMatchObject({
      adjustment: -20,
      adjustmentLabel: "Regular guest",
      adjustmentBeforeTax: true,
      taxableAmount: 100,
      grandTotal: 105,
    });

    const wrong = await api().patch(`/api/orders/${orderId}/pay`).set(bearer(owner)).send({ payments: [{ method: "cash", amount: 126 }] });
    expect(wrong.status).toBe(400);
    const paid = await api().patch(`/api/orders/${orderId}/pay`).set(bearer(owner)).send({ payments: [{ method: "cash", amount: 105 }] });
    expect(paid.status).toBe(200);
    expect(paid.body.status).toBe("closed");

    const register = await api().get("/api/orders/invoices").set(bearer(owner));
    const row = register.body.find((r: { invoiceNumber: string }) => r.invoiceNumber === billed.body.invoiceNumber);
    expect(row).toMatchObject({ grandTotal: 105 });

    // Once it is paid there is nothing left to correct.
    const late = await adjust(orderId, { amount: -10, label: "Too late" });
    expect(late.status).toBe(409);
    expect(late.body.message).toBe("Only an unpaid order can be adjusted.");
    expect((await api().delete(`/api/orders/${orderId}/adjustment`).set(bearer(owner))).status).toBe(409);
  });

  it("can be changed on a billed bill before it is paid, keeping the invoice number and its tax rates", async () => {
    const orderId = await dosa("Right at the till");
    const billed = await api().post(`/api/orders/${orderId}/bill`).set(bearer(owner)).send({});
    expect(billed.body.bill).toMatchObject({ adjustment: 0, grandTotal: 126 });

    // Today's rates changing afterwards does not touch the bill: it keeps the rates it was made with.
    await Restaurant.updateOne({ _id: world.restaurantId }, { $set: { "taxRates.0.percent": 9 } });
    try {
      const added = await adjust(orderId, { amount: -20, label: "Round figure" });
      expect(added.status).toBe(200);
      expect(added.body).toMatchObject({ status: "billed", invoiceNumber: billed.body.invoiceNumber });
      expect(added.body.bill).toMatchObject({ adjustment: -20, taxableAmount: 100, grandTotal: 105, roundOff: 0 });
      expect(added.body.bill.taxLines.map((t: { amount: number }) => t.amount)).toEqual([2.5, 2.5]);
    } finally {
      await Restaurant.updateOne({ _id: world.restaurantId }, { $set: { "taxRates.0.percent": 2.5 } });
    }
    expect((await detail(orderId)).totals).toMatchObject({ adjustment: -20, grandTotal: 105 });

    // Changing it again starts from the bill without the adjustment, not on top of it.
    expect((await adjust(orderId, { amount: 20, label: "Packing" })).body.bill).toMatchObject({
      adjustment: 20,
      taxableAmount: 140,
      grandTotal: 147,
    });
    // The most that can come off is the bill before GST.
    const tooMuch = await adjust(orderId, { amount: -121, label: "Too much" });
    expect(tooMuch.status).toBe(400);
    expect(tooMuch.body.message).toBe("You can't take off more than the bill before GST: ₹120.00");

    const removed = await api().delete(`/api/orders/${orderId}/adjustment`).set(bearer(owner));
    expect(removed.status).toBe(200);
    expect(removed.body.bill).toMatchObject({ adjustment: 0, taxableAmount: 120, grandTotal: 126, adjustmentLabel: "" });
    expect((await Order.findById(orderId))!.adjustment ?? null).toBeNull();

    // The staff discount limit applies on a billed bill too.
    expect((await adjust(orderId, { amount: -20, label: "Regular guest" }, manager)).status).toBe(403);
    expect((await adjust(orderId, { amount: -12, label: "Regular guest" }, manager)).status).toBe(200);
    const pay = await api().patch(`/api/orders/${orderId}/pay`).set(bearer(owner)).send({ payments: [{ method: "cash", amount: 113 }] });
    expect(pay.status).toBe(200);
  });

  it("is kept when the bill is reopened and can be changed then", async () => {
    const orderId = await dosa();
    await adjust(orderId, { amount: 20, label: "Cake cutting" });
    await api().post(`/api/orders/${orderId}/bill`).set(bearer(owner)).send({});
    expect((await api().post(`/api/orders/${orderId}/reopen`).set(bearer(owner)).send({ reason: "Fix the bill" })).status).toBe(200);
    expect((await detail(orderId)).totals).toMatchObject({ adjustment: 20, adjustmentLabel: "Cake cutting", grandTotal: 147 });
    expect((await adjust(orderId, { amount: 10, label: "Cake cutting" })).status).toBe(200);
    // 130 + 6.50 GST = 136.50, rounded to 137.
    expect((await detail(orderId)).totals).toMatchObject({ adjustment: 10, taxableAmount: 130, grandTotal: 137 });
  });

  it("can be removed, and writes both changes to the audit log", async () => {
    const orderId = await dosa("Audit me");
    await adjust(orderId, { amount: -6, label: "Short change", reason: "Short on change" });
    const removed = await api().delete(`/api/orders/${orderId}/adjustment`).set(bearer(owner));
    expect(removed.status).toBe(200);
    expect(removed.body.adjustment).toBeNull();
    expect((await detail(orderId)).totals).toMatchObject({ adjustment: 0, grandTotal: 126 });

    const audit = await api().get("/api/audit").set(bearer(owner));
    const text = JSON.stringify(audit.body.entries);
    expect(text).toContain('Took off ₹6 as \\"Short change\\" before GST');
    expect(text).toContain("Short on change");
    expect(text).toContain('Removed the -₹6 \\"Short change\\" adjustment');
  });

  it("keeps an adjustment saved before the change after GST, until it is changed", async () => {
    const orderId = await dosa("Old adjustment");
    // As an adjustment made before 27 December 2026 was saved: no name and no beforeTax.
    await Order.updateOne({ _id: orderId }, { $set: { adjustment: { amount: 10, reason: "Old one" } } });
    expect((await detail(orderId)).totals).toMatchObject({
      taxableAmount: 120,
      adjustment: 10,
      adjustmentBeforeTax: false,
      grandTotal: 136,
    });
    const billed = await api().post(`/api/orders/${orderId}/bill`).set(bearer(owner)).send({});
    expect(billed.body.bill).toMatchObject({ adjustment: 10, adjustmentBeforeTax: false, grandTotal: 136 });

    const order = (await Order.findById(orderId))!;
    const restaurant = (await Restaurant.findById(world.restaurantId))!;
    const items = await OrderItem.find({ orderId });
    const text = billText(order as never, items as never, restaurant as never);
    // Printed as before, after the round off, under the plain name.
    expect(text.find((t) => t.startsWith("Adjustment"))).toMatch(/Adjustment\s+\+10\.00$/);
    expect(text.findIndex((t) => t.startsWith("Adjustment"))).toBeGreaterThan(text.findIndex((t) => t.startsWith("CGST")));

    // Changing it makes it a named adjustment before GST, worked out from the bill without the old one.
    const changed = await adjust(orderId, { amount: -20, label: "Regular guest" });
    expect(changed.body.bill).toMatchObject({ adjustment: -20, adjustmentBeforeTax: true, taxableAmount: 100, grandTotal: 105 });
  });
});

describe("what is refused", () => {
  it("needs a whole, non-zero amount and a name; the note is optional", async () => {
    const orderId = await dosa();
    expect((await adjust(orderId, { amount: 0, label: "Nothing" })).status).toBe(400);
    expect((await adjust(orderId, { amount: 10.5, label: "Paise" })).body.message).toBe("Enter a whole number of rupees");
    const noName = await adjust(orderId, { amount: 10, reason: "No name" });
    expect(noName.status).toBe(400);
    expect(noName.body.message).toBe("Give the adjustment a name, for example Corkage");
    expect((await adjust(orderId, { amount: 10, label: "X" })).status).toBe(400);
    expect((await adjust(orderId, { amount: 10, label: "A".repeat(41) })).body.message).toBe("Keep the name under 40 characters");
    expect((await adjust(orderId, { amount: 500000, label: "Too much" })).status).toBe(400);
    expect((await adjust(orderId, { label: "No amount" })).status).toBe(400);
    expect((await adjust(orderId, { amount: 10, label: "Service" })).status).toBe(200);
  });

  it("can't take off more than the bill before GST, or adjust an empty one", async () => {
    const orderId = await dosa();
    const tooMuch = await adjust(orderId, { amount: -121, label: "Free meal" });
    expect(tooMuch.status).toBe(400);
    expect(tooMuch.body.message).toBe("You can't take off more than the bill before GST: ₹120.00");
    expect((await adjust(orderId, { amount: -120, label: "Free meal" })).status).toBe(200);
    expect((await detail(orderId)).totals).toMatchObject({ taxableAmount: 0, grandTotal: 0 });

    const empty = await api().post("/api/orders/takeaway").set(bearer(owner)).send({ customerName: "Nothing yet" });
    const none = await adjust(empty.body._id, { amount: 10, label: "Nothing on it" });
    expect(none.status).toBe(409);
    expect(none.body.message).toBe("Add items before adjusting the bill");
  });

  it("keeps the taxable value from going below zero when items are cancelled afterwards", async () => {
    const orderId = await counterOrder(
      owner,
      [
        { foodItemId: world.food.dosa, quantity: 1 },
        { foodItemId: world.food.vada, quantity: 1 },
      ],
      "Shrinking bill",
      { sendToKitchen: false }
    );
    expect((await adjust(orderId, { amount: -150, label: "Settling a dispute" })).status).toBe(200);
    const items = (await detail(orderId)).items as { _id: string; foodName: string }[];
    const vada = items.find((i) => i.foodName === "Medu Vada")!;
    expect((await api().patch(`/api/orders/items/${vada._id}/cancel`).set(bearer(owner)).send({})).status).toBe(200);
    // The bill is now Rs.120 before GST, so only Rs.120 comes off, and the total stops at zero.
    expect((await detail(orderId)).totals).toMatchObject({ adjustment: -120, taxableAmount: 0, grandTotal: 0 });
  });

  it("holds staff to their discount limit, counting the manual discount already given", async () => {
    const orderId = await dosa("Limit test");
    const over = await adjust(orderId, { amount: -20, label: "Regular guest" }, manager);
    expect(over.status).toBe(403);
    expect(over.body.message).toBe(
      "Your discount limit is 10% of the bill, counting any discount already given. Ask the owner to take off more."
    );
    // 10% of Rs.120 is Rs.12; adding money is not limited.
    expect((await adjust(orderId, { amount: -12, label: "Regular guest" }, manager)).status).toBe(200);
    expect((await adjust(orderId, { amount: 500, label: "Private dining" }, manager)).status).toBe(200);

    // A 5% discount (Rs.6) already uses half of it.
    await api().put(`/api/orders/${orderId}/discount`).set(bearer(manager)).send({ type: "percent", value: 5, reason: "Regular guest" });
    expect((await adjust(orderId, { amount: -7, label: "More" }, manager)).status).toBe(403);
    expect((await adjust(orderId, { amount: -6, label: "More" }, manager)).status).toBe(200);
    // The owner has no limit.
    expect((await adjust(orderId, { amount: -60, label: "Birthday" })).status).toBe(200);
  });

  it("needs the Orders permission and a login", async () => {
    const orderId = await dosa();
    expect((await api().put(`/api/orders/${orderId}/adjustment`).send({ amount: 5, label: "No login" })).status).toBe(401);
    const chef = await api().post("/api/auth/chef/login").send({ username: "chef1", password: "Chef@123" });
    expect((await adjust(orderId, { amount: 5, label: "A chef" }, chef.body.token)).status).toBe(403);
  });
});

function billText(order: never, items: never, restaurant: never) {
  const totals = totalsForOrder(order, items, restaurant);
  const lines = decodeEscPos(
    renderBill({ restaurant, order, orderLabel: "Bill", items, totals, paperWidth: 80 })
  ) as { kind: string; runs?: { text: string }[] }[];
  return lines.filter((l) => l.kind === "text").map((l) => (l.runs ?? []).map((r) => r.text).join(""));
}

describe("where the adjustment shows", () => {
  let orderId: string;
  let invoiceNumber: string;

  beforeAll(async () => {
    orderId = await dosa("Shown everywhere");
    await adjust(orderId, { amount: -20, label: "Regular guest" });
    const billed = await api().post(`/api/orders/${orderId}/bill`).set(bearer(owner)).send({});
    invoiceNumber = billed.body.invoiceNumber;
    await api().patch(`/api/orders/${orderId}/pay`).set(bearer(owner)).send({ paymentMethod: "cash" });
  });

  it("prints on the thermal bill under its name, before GST, whatever the layout hides", async () => {
    const order = (await Order.findById(orderId))!;
    const restaurant = (await Restaurant.findById(world.restaurantId))!;
    const items = await OrderItem.find({ orderId });
    expect(totalsForOrder(order, items, restaurant)).toMatchObject({ adjustment: -20, grandTotal: 105 });
    const text = billText(order as never, items as never, restaurant as never);
    const at = text.findIndex((t) => t.startsWith("Regular guest"));
    expect(text[at]).toMatch(/Regular guest\s+-20\.00$/);
    expect(at).toBeLessThan(text.findIndex((t) => t.startsWith("Taxable value")));
    expect(text.some((t) => t.startsWith("Adjustment"))).toBe(false);
    expect(text.find((t) => t.startsWith("Grand Total"))).toMatch(/Rs\.105\.00$/);
  });

  it("is in the public bill and the invoice PDF still renders", async () => {
    const shared = await api().post(`/api/bills/${orderId}/share`).set({ ...bearer(owner), Origin: "https://kaffi.example" });
    const token = shared.body.url.split("/bill/")[1];
    const pub = await api().get(`/api/bills/public/${token}`);
    expect(pub.status).toBe(200);
    expect(pub.body.totals).toMatchObject({ adjustment: -20, adjustmentLabel: "Regular guest", adjustmentBeforeTax: true, grandTotal: 105 });
    expect((await api().get(`/api/bills/public/${token}/pdf`)).status).toBe(200);
  });

  it("is inside the taxable value in the GST report, named, so invoice value still adds up", async () => {
    const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
    const report = await api().get(`/api/gst/report?from=${day(-1)}&to=${day(1)}`).set(bearer(owner));
    expect(report.status).toBe(200);
    const row = report.body.invoices.find((r: { invoiceNumber: string }) => r.invoiceNumber === invoiceNumber);
    expect(row).toMatchObject({
      taxableValue: 100,
      taxAdjustment: -20,
      adjustmentLabel: "Regular guest",
      gst: 5,
      roundOff: 0,
      adjustment: 0,
      grandTotal: 105,
    });
    const s = report.body.summary;
    expect(s.taxAdjustment).toBeLessThan(0);
    expect(Math.round((s.taxableValue + s.gst + s.roundOff + s.adjustment) * 100) / 100).toBe(s.invoiceValue);
  });

  it("is in the day report totals", async () => {
    const preview = await api().get("/api/day-close/preview").set(bearer(owner));
    expect(preview.status).toBe(200);
    const t = preview.body.totals;
    expect(t.taxAdjustment).toBeLessThan(0);
    expect(Math.round((t.taxable + t.tax + t.roundOff + t.adjustment) * 100) / 100).toBe(t.net);
  });
});
