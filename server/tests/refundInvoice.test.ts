import { beforeAll, describe, expect, it } from "vitest";

import Order from "../src/models/Order";
import OrderItem from "../src/models/OrderItem";
import Restaurant from "../src/models/Restaurant";
import { totalsForOrder } from "../src/modules/orders/orders.billing";
import { renderBill } from "../src/modules/printing/printing.render";
import { billedItems, mergeBillLines, refundLabel } from "../src/utils/billLines";
import { decodeEscPos } from "../src/utils/escposPreview";
import { refundInfoOf } from "../src/utils/refundInfo";
import { api, bearer, counterOrder, createWorld, loginAdmin, World } from "./fixtures";

// 2 dosas (240) + 1 vada (60) = 300, GST 5% = 15, so the bill is 315; a vada is 63 of it and a dosa 126.
let world: World;
let owner: string;

beforeAll(async () => {
  world = await createWorld();
  owner = await loginAdmin();
});

async function paidBill() {
  const id = await counterOrder(owner, [
    { foodItemId: world.food.dosa, quantity: 2 },
    { foodItemId: world.food.vada, quantity: 1 },
  ]);
  const paid = await api().patch(`/api/orders/${id}/pay`).set(bearer(owner)).send({ paymentMethod: "cash" });
  expect(paid.status).toBe(200);
  const items = await OrderItem.find({ orderId: id }).lean();
  const item = (foodId: string) => items.find((i) => i.foodItemId?.toString() === foodId)!._id.toString();
  const order = await Order.findById(id).lean();
  return { id, invoiceNumber: order!.invoiceNumber as string, dosa: item(world.food.dosa), vada: item(world.food.vada) };
}

const refund = (body: object) => api().post("/api/refunds").set(bearer(owner)).send(body);

async function register(invoiceNumber: string) {
  const res = await api().get(`/api/orders/invoices?number=${encodeURIComponent(invoiceNumber)}`).set(bearer(owner));
  expect(res.status).toBe(200);
  expect(res.body).toHaveLength(1);
  return res.body[0];
}

async function publicBill(orderId: string) {
  const shared = await api().post(`/api/bills/${orderId}/share`).set({ ...bearer(owner), Origin: "https://kaffi.example" });
  const token = shared.body.url.split("/bill/")[1];
  const pub = await api().get(`/api/bills/public/${token}`);
  expect(pub.status).toBe(200);
  return { token, bill: pub.body };
}

async function thermalText(orderId: string) {
  const order = (await Order.findById(orderId))!;
  const restaurant = (await Restaurant.findById(world.restaurantId))!;
  const items = await OrderItem.find({ orderId });
  const totals = totalsForOrder(order, items, restaurant);
  const lines = decodeEscPos(renderBill({ restaurant, order, orderLabel: "Counter", items, totals, paperWidth: 80 })) as {
    kind: string;
    runs?: { text: string }[];
  }[];
  return lines.filter((l) => l.kind === "text").map((l) => (l.runs ?? []).map((r) => r.text).join(""));
}

describe("a refunded bill, on the invoice documents", () => {
  it("is plain Paid in the register, and on every invoice, until something is refunded", async () => {
    const { id, invoiceNumber } = await paidBill();
    const row = await register(invoiceNumber);
    expect(row).toMatchObject({ status: "paid", grandTotal: 315, refunded: 0, refundStatus: null, netReceived: null });
    const { bill } = await publicBill(id);
    expect(bill.order.title).toBe("Tax Invoice");
    expect(bill.order.refund).toBeNull();
    const text = await thermalText(id);
    expect(text.some((t) => t.includes("Refunded"))).toBe(false);
    expect(text.some((t) => t === "Tax Invoice")).toBe(true);
  });

  it("shows a partly refunded bill in the register with what was kept, its number and total unchanged", async () => {
    const { id, invoiceNumber, vada } = await paidBill();
    await refund({ orderId: id, items: [{ itemId: vada }], method: "cash", reason: "customer_cancelled" });
    const row = await register(invoiceNumber);
    expect(row).toMatchObject({
      invoiceNumber,
      status: "paid",
      grandTotal: 315,
      refunded: 63,
      refundStatus: "partial",
      netReceived: 252,
    });
  });

  it("marks the register row refunded once everything paid has gone back", async () => {
    const { id, invoiceNumber } = await paidBill();
    await refund({ orderId: id, amount: 315, method: "cash", reason: "other" });
    expect(await register(invoiceNumber)).toMatchObject({
      status: "paid",
      grandTotal: 315,
      refunded: 315,
      refundStatus: "full",
      netReceived: 0,
    });
  });

  it("keeps a dish refunded in full on the invoice, marked, so the lines still add up to the total", async () => {
    const { id, vada, dosa } = await paidBill();
    await refund({ orderId: id, items: [{ itemId: vada }], method: "cash", reason: "customer_cancelled" });
    await refund({ orderId: id, items: [{ itemId: dosa, quantity: 1 }], method: "cash", reason: "quality_issue" });
    // The kitchen and stock let go of the vada, but the invoice still bills it.
    expect((await OrderItem.findById(vada).lean())?.status).toBe("cancelled");

    const { bill } = await publicBill(id);
    expect(bill.order.title).toBe("Tax Invoice - PARTLY REFUNDED");
    expect(bill.order.refund).toMatchObject({ refunded: 189, paid: 315, net: 126, state: "partial" });
    const byName = (name: string) => bill.items.find((i: { foodName: string }) => i.foodName === name);
    expect(byName("Medu Vada")).toMatchObject({ quantity: 1, total: 60, refundedQty: 1 });
    expect(byName("Masala Dosa")).toMatchObject({ quantity: 2, total: 240, refundedQty: 1 });
    const lines = bill.items.reduce((sum: number, i: { total: number }) => sum + i.total, 0);
    expect(lines).toBe(bill.totals.subtotal);
    expect(bill.totals.grandTotal).toBe(315);
  });

  it("prints the refund on the thermal bill", async () => {
    const { id, vada } = await paidBill();
    await refund({ orderId: id, items: [{ itemId: vada }], method: "cash", reason: "customer_cancelled" });
    const text = await thermalText(id);
    expect(text).toContain("Tax Invoice - PARTLY REFUNDED");
    expect(text.find((t) => t.startsWith("Medu Vada"))).toContain("(Refunded)");
    expect(text.find((t) => t.startsWith("Refunded"))).toMatch(/Refunded\s+-63\.00$/);
    expect(text.find((t) => t.startsWith("Net received"))).toMatch(/Net received\s+252\.00$/);
    expect(text.find((t) => t.startsWith("Grand Total"))).toMatch(/Rs\.315\.00$/);
  });

  it("says Refunded (all) on the title and the invoice PDF still renders", async () => {
    const { id } = await paidBill();
    await refund({ orderId: id, amount: 315, method: "cash", reason: "other" });
    const { token, bill } = await publicBill(id);
    expect(bill.order.title).toBe("Tax Invoice - REFUNDED");
    expect(bill.order.refund).toMatchObject({ state: "full", net: 0 });
    // Everything on the order left the kitchen, and still shows on the invoice.
    expect(bill.items).toHaveLength(2);
    const text = await thermalText(id);
    expect(text.find((t) => t.startsWith("Refunded"))).toMatch(/Refunded \(all\)\s+-315\.00$/);

    const pdf = await api().get(`/api/orders/${id}/invoice/pdf`).set(bearer(owner));
    expect(pdf.status).toBe(200);
    expect(pdf.headers["content-type"]).toContain("application/pdf");
    expect((await api().get(`/api/bills/public/${token}/pdf`)).status).toBe(200);
  });

  it("leaves pay-later out of what was received", () => {
    const info = refundInfoOf({
      status: "closed",
      refundedTotal: 50,
      payments: [
        { method: "cash", amount: 100 },
        { method: "credit", amount: 215 },
      ],
    });
    expect(info).toMatchObject({ paid: 100, refunded: 50, net: 50, state: "partial" });
    expect(refundInfoOf({ status: "closed", voidedAt: new Date(), refundedTotal: 50, payments: [] })).toBeNull();
    expect(refundInfoOf({ status: "billed", refundedTotal: 50, payments: [] })).toBeNull();
  });
});

describe("refunded lines", () => {
  interface Line {
    foodName: string;
    quantity: number;
    total: number;
    unitPrice: number;
    kotRound: number;
    status?: string;
    cancelReason?: string;
    refundedQty?: number;
  }
  const line = (over: Partial<Line> = {}): Line => ({ foodName: "Dosa", quantity: 1, total: 120, unitPrice: 120, kotRound: 1, ...over });

  it("keeps lines refunded in full and drops dishes cancelled for any other reason", () => {
    const kept = billedItems([
      line({ status: "served" }),
      line({ foodName: "Vada", status: "cancelled", cancelReason: "refunded" }),
      line({ foodName: "Idli", status: "cancelled", cancelReason: "wrong_item" }),
      line({ foodName: "Poori", status: "cancelled" }),
    ]);
    expect(kept.map((i) => i.foodName)).toEqual(["Dosa", "Vada"]);
  });

  it("adds up refunded plates when lines merge, and words them", () => {
    const merged = mergeBillLines([
      line({ quantity: 2, total: 240, status: "served", refundedQty: 1 }),
      line({ status: "cancelled", cancelReason: "refunded" }),
    ]);
    expect(merged).toHaveLength(1);
    expect(merged[0]).toMatchObject({ quantity: 3, total: 360, refundedQty: 2 });
    expect(refundLabel(merged[0])).toBe(" (2 Refunded)");
    expect(refundLabel({ quantity: 1, refundedQty: 1 })).toBe(" (Refunded)");
    expect(refundLabel({ quantity: 2, refundedQty: 0 })).toBe("");
  });
});
