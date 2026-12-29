import { Types } from "mongoose";
import { beforeAll, describe, expect, it } from "vitest";

import StockMovement from "../src/models/StockMovement";
import { api, bearer, createWorld, loginAdmin } from "./fixtures";

let owner: string;
const stock: Record<string, string> = {};

const inv = (path: string) => `/api/inventory${path}`;
const items = async () => (await api().get(inv("/items")).set(bearer(owner))).body;
const row = async (name: string) => (await items()).find((i: { name: string }) => i.name === name);
const post = (path: string, body: object) => api().post(inv(path)).set(bearer(owner)).send(body);
const buy = (name: string, quantity: number, unitPrice: number, extra: object = {}) =>
  post("/purchases", { lines: [{ stockItemId: stock[name], quantity, unitPrice }], ...extra });
const remove = (id: string) => api().delete(inv(`/purchases/${id}`)).set(bearer(owner));
const setGodown = (godown: boolean) => api().put(inv("/settings")).set(bearer(owner)).send({ godown });

beforeAll(async () => {
  await createWorld();
  owner = await loginAdmin();
  for (const item of [
    { name: "Rice", unit: "g", purchaseUnit: "kg", purchaseFactor: 1000 },
    { name: "Oil", unit: "ml", purchaseUnit: "L", purchaseFactor: 1000 },
  ]) {
    const res = await post("/items", item);
    expect(res.status).toBe(201);
    stock[item.name] = res.body._id;
  }
});

describe("deleting a purchase", () => {
  it("takes the stock it added back out, removes it from the register and keeps the other purchases", async () => {
    const first = await buy("Rice", 5, 80, { invoiceRef: "INV-1" });
    const second = await buy("Rice", 2, 90, { invoiceRef: "INV-2" });
    expect(await row("Rice")).toMatchObject({ onHand: 7000 });

    expect((await remove(second.body._id)).status).toBe(204);
    expect(await row("Rice")).toMatchObject({ onHand: 5000 });
    const register = await api().get(inv("/purchases")).set(bearer(owner));
    expect(register.body.purchases.map((p: { invoiceRef: string }) => p.invoiceRef)).toEqual(["INV-1"]);
    expect(register.body.total).toBe(400);
    // The purchase's movements are gone with it, so the history and the usage report never saw it.
    expect(await StockMovement.countDocuments({ purchaseId: second.body._id })).toBe(0);
    expect(await StockMovement.countDocuments({ purchaseId: first.body._id })).toBe(1);

    // Deleting it again is a plain 404, and an id from nowhere too.
    expect((await remove(second.body._id)).status).toBe(404);
    expect((await remove(new Types.ObjectId().toString())).status).toBe(404);
    expect((await remove("not-an-id")).status).toBe(400);
  });

  it("puts the item's cost back to the previous purchase's price when it was the latest", async () => {
    // Rice cost 80/kg = 0.08 a gram; the 90/kg purchase made it 0.09 and then went away.
    expect((await row("Rice")).avgCost).toBeCloseTo(0.08, 6);

    const older = await buy("Oil", 10, 100);
    const newer = await buy("Oil", 1, 150);
    expect((await row("Oil")).avgCost).toBeCloseTo(0.15, 6);
    // Deleting the older one leaves today's price (the newer purchase) alone.
    expect((await remove(older.body._id)).status).toBe(204);
    expect((await row("Oil")).avgCost).toBeCloseTo(0.15, 6);
    expect(await row("Oil")).toMatchObject({ onHand: 1000 });
    // Deleting the only purchase left leaves the cost as it was: there is nothing earlier to go back to.
    expect((await remove(newer.body._id)).status).toBe(204);
    expect(await row("Oil")).toMatchObject({ onHand: 0 });
    expect((await row("Oil")).avgCost).toBeCloseTo(0.15, 6);
  });

  it("is refused when the stock it added is no longer there, and changes nothing", async () => {
    const bought = await buy("Oil", 3, 100);
    // 2.5 L of the 3 L is thrown away.
    expect((await post("/disposals", { stockItemId: stock.Oil, quantity: 2500, reason: "spoiled" })).status).toBe(201);
    const res = await remove(bought.body._id);
    expect(res.status).toBe(409);
    expect(res.body.message).toBe(
      "Can't delete this purchase: it added 3000 ml of Oil, but only 500 ml is in stock now (the rest was used, thrown away or moved)."
    );
    expect(await row("Oil")).toMatchObject({ onHand: 500 });
    expect(await StockMovement.countDocuments({ purchaseId: bought.body._id })).toBe(1);
    expect((await api().get(inv("/purchases")).set(bearer(owner))).body.purchases).toHaveLength(2);
  });

  it("handles a bill with several items, all or nothing", async () => {
    const bill = await post("/purchases", {
      lines: [
        { stockItemId: stock.Rice, quantity: 1, unitPrice: 85 },
        { stockItemId: stock.Oil, quantity: 4, unitPrice: 120 },
      ],
    });
    expect(bill.status).toBe(201);
    expect(await row("Rice")).toMatchObject({ onHand: 6000 });
    expect(await row("Oil")).toMatchObject({ onHand: 4500 });
    expect((await remove(bill.body._id)).status).toBe(204);
    expect(await row("Rice")).toMatchObject({ onHand: 5000 });
    expect(await row("Oil")).toMatchObject({ onHand: 500 });
    // Rice goes back to 0.08, Oil to the price of the purchase before it.
    expect((await row("Rice")).avgCost).toBeCloseTo(0.08, 6);
    expect((await row("Oil")).avgCost).toBeCloseTo(0.1, 6);
  });

  it("is written to the audit log", async () => {
    const bought = await buy("Rice", 1, 70, { invoiceRef: "INV-AUDIT" });
    expect((await remove(bought.body._id)).status).toBe(204);
    const audit = await api().get("/api/audit").set(bearer(owner));
    expect(audit.status).toBe(200);
    expect(JSON.stringify(audit.body.entries)).toContain("Deleted purchase (INV-AUDIT)");
  });

  it("needs edit access to Inventory", async () => {
    const bought = await buy("Rice", 1, 70);
    // The manager login has no Inventory access at all; a signed-out call is refused too.
    const manager = await loginAdmin("manager", "Manager@123");
    expect((await api().delete(inv(`/purchases/${bought.body._id}`)).set(bearer(manager))).status).toBe(403);
    expect((await api().delete(inv(`/purchases/${bought.body._id}`))).status).toBe(401);
    expect(await row("Rice")).toMatchObject({ onHand: 6000 });
    expect((await remove(bought.body._id)).status).toBe(204);
  });
});

describe("purchases with a godown", () => {
  it("go into the godown, and a purchase there can be deleted only while the godown still holds it", async () => {
    expect((await setGodown(true)).status).toBe(200);

    const plain = await buy("Rice", 4, 90);
    expect(plain.body.store).toBe("godown");
    expect(await row("Rice")).toMatchObject({ onHand: 5000, godownOnHand: 4000 });
    const kitchen = await buy("Rice", 1, 90, { store: "kitchen" });
    expect(kitchen.status).toBe(400);
    expect(kitchen.body.message).toBe("Purchases go into the godown. Move what the kitchen needs over from the Godown tab.");

    // 3 kg goes over to the kitchen, so only 1 kg of the 4 kg is left to take back.
    expect(
      (await post("/transfers", { from: "godown", to: "kitchen", lines: [{ stockItemId: stock.Rice, quantity: 3000 }] })).status
    ).toBe(201);
    const refused = await remove(plain.body._id);
    expect(refused.status).toBe(409);
    expect(refused.body.message).toBe(
      "Can't delete this purchase: it added 4000 g of Rice, but only 1000 g is in the godown now (the rest was used, thrown away or moved)."
    );

    // Move it back and the purchase can go; the kitchen's count is untouched by the delete.
    expect(
      (await post("/transfers", { from: "kitchen", to: "godown", lines: [{ stockItemId: stock.Rice, quantity: 3000 }] })).status
    ).toBe(201);
    expect((await remove(plain.body._id)).status).toBe(204);
    expect(await row("Rice")).toMatchObject({ onHand: 5000, godownOnHand: 0 });
  });

  it("go back to the kitchen once the godown is switched off, and a godown purchase can still be asked for by name", async () => {
    expect((await setGodown(false)).status).toBe(200);
    const plain = await buy("Rice", 1, 90);
    expect(plain.body.store).toBe("kitchen");
    const named = await buy("Rice", 1, 90, { store: "godown" });
    expect(named.body.store).toBe("godown");
    expect(await row("Rice")).toMatchObject({ onHand: 6000, godownOnHand: 1000 });
    expect((await remove(named.body._id)).status).toBe(204);
    expect((await remove(plain.body._id)).status).toBe(204);
    expect(await row("Rice")).toMatchObject({ onHand: 5000, godownOnHand: 0 });
  });
});
