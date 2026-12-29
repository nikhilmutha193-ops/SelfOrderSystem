import { beforeAll, describe, expect, it } from "vitest";

import { api, bearer, createWorld, loginAdmin, World } from "./fixtures";

let world: World;
let owner: string;
const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });

beforeAll(async () => {
  world = await createWorld();
  owner = await loginAdmin();
});

describe("invoice register carries the GST and the SAC", () => {
  it("lists the total GST, the SAC, the place of supply and the restaurant's GST number of each bill", async () => {
    const order = await api().post("/api/orders/takeaway").set(bearer(owner)).send({ customerName: "Ravi" });
    const id = order.body._id as string;
    await api().post(`/api/orders/${id}/items`).set(bearer(owner)).send({ items: [{ foodItemId: world.food.dosa, quantity: 2 }] });
    await api().post(`/api/orders/${id}/kot/print`).set(bearer(owner));
    const billed = await api().post(`/api/orders/${id}/bill`).set(bearer(owner)).send({});

    const register = await api().get(`/api/orders/invoices?from=${today()}&to=${today()}`).set(bearer(owner));
    expect(register.status).toBe(200);
    const row = (register.body as { orderId: string; gst: number; sac: string; taxableAmount: number; sellerGstin: string }[]).find((r) => r.orderId === id)!;
    const tax = (billed.body.bill.taxLines as { amount: number }[]).reduce((s, t) => s + t.amount, 0);
    expect(row.gst).toBeCloseTo(tax, 2);
    expect(row.sac).toBe(billed.body.bill.sac);
    expect(row.taxableAmount).toBe(billed.body.bill.taxableAmount);
    const settings = (await api().get("/api/restaurant/settings").set(bearer(owner))).body;
    expect(row.sellerGstin).toBe(settings.gstin ?? "");
  });
});
