import { Types } from "mongoose";
import { beforeAll, describe, expect, it } from "vitest";

import FoodItem from "../src/models/FoodItem";
import StockMovement from "../src/models/StockMovement";
import { api, bearer, counterOrder, createWorld, loginAdmin, World } from "./fixtures";

let world: World;
let owner: string;
const stock: Record<string, string> = {};

const inv = (path: string) => `/api/inventory${path}`;
const items = async () => (await api().get(inv("/items")).set(bearer(owner))).body;
const row = async (name: string) => (await items()).find((i: { name: string }) => i.name === name);
const post = (path: string, body: object) => api().post(inv(path)).set(bearer(owner)).send(body);
const transfer = (body: object) => post("/transfers", body);

beforeAll(async () => {
  world = await createWorld();
  owner = await loginAdmin();
  for (const item of [
    { name: "Milk", unit: "ml", purchaseUnit: "L", purchaseFactor: 1000 },
    { name: "Sugar", unit: "g", purchaseUnit: "kg", purchaseFactor: 1000 },
    { name: "Salt", unit: "g", purchaseUnit: "kg", purchaseFactor: 1000 },
  ]) {
    const res = await post("/items", item);
    expect(res.status).toBe(201);
    stock[item.name] = res.body._id;
  }
  const recipe = await api()
    .put(inv(`/recipes/${world.food.coffee}`))
    .set(bearer(owner))
    .send({ lines: [{ stockItemId: stock.Milk, quantity: 150, key: true }] });
  expect(recipe.status).toBe(200);
});

describe("turning the godown on", () => {
  it("is off to begin with and is switched on or off on its own, apart from automatic sold-out", async () => {
    const before = await api().get(inv("/settings")).set(bearer(owner));
    expect(before.body).toEqual({ autoSoldOut: false, godown: false, godownAccess: "edit" });

    const on = await api().put(inv("/settings")).set(bearer(owner)).send({ godown: true });
    expect(on.status).toBe(200);
    expect(on.body).toEqual({ autoSoldOut: false, godown: true, godownAccess: "edit" });

    // The old call that only sent autoSoldOut still works and leaves the godown as it was.
    const sold = await api().put(inv("/settings")).set(bearer(owner)).send({ autoSoldOut: true });
    expect(sold.body).toEqual({ autoSoldOut: true, godown: true, godownAccess: "edit" });

    expect((await api().put(inv("/settings")).set(bearer(owner)).send({})).status).toBe(400);
    expect((await api().put(inv("/settings")).set(bearer(owner)).send({ godown: "yes" })).status).toBe(400);
  });
});

describe("stock in the godown", () => {
  it("a purchase into the godown adds to the godown and leaves the kitchen alone", async () => {
    const res = await post("/purchases", {
      store: "godown",
      lines: [{ stockItemId: stock.Milk, quantity: 10, unitPrice: 60 }],
    });
    expect(res.status).toBe(201);
    expect(res.body.store).toBe("godown");

    const milk = await row("Milk");
    expect(milk).toMatchObject({ onHand: 0, godownOnHand: 10000, totalOnHand: 10000, value: 0 });
    expect(milk.avgCost).toBeCloseTo(0.06, 6);
    expect(milk.godownValue).toBe(600);

    // With the godown on, a purchase with no store goes to the godown too, and the kitchen can't be picked.
    const plain = await post("/purchases", { lines: [{ stockItemId: stock.Milk, quantity: 1, unitPrice: 60 }] });
    expect(plain.body.store).toBe("godown");
    const kitchen = await post("/purchases", { store: "kitchen", lines: [{ stockItemId: stock.Milk, quantity: 1, unitPrice: 60 }] });
    expect(kitchen.status).toBe(400);
    expect(kitchen.body.message).toMatch(/godown/);
    // The kitchen is stocked by moving stock over, or by counting what is on its shelf.
    const shelf = await post("/movements", { stockItemId: stock.Milk, type: "adjustment", quantity: 1000, note: "On the shelf" });
    expect(shelf.status).toBe(201);
    expect(await row("Milk")).toMatchObject({ onHand: 1000, godownOnHand: 11000, totalOnHand: 12000 });

    const register = await api().get(inv("/purchases")).set(bearer(owner));
    expect(register.body.purchases.map((p: { store: string }) => p.store)).toEqual(["godown", "godown"]);
    // Take the extra litre back out again so the later tests start from 10 L in the godown.
    expect((await api().delete(inv(`/purchases/${plain.body._id}`)).set(bearer(owner))).status).toBe(204);
    expect(await row("Milk")).toMatchObject({ onHand: 1000, godownOnHand: 10000, totalOnHand: 11000 });
  });

  it("wastage and adjustments can be for the godown", async () => {
    const res = await post("/movements", {
      stockItemId: stock.Milk,
      type: "adjustment",
      store: "godown",
      quantity: -100,
      note: "Leaked in the godown",
    });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ onHand: 1000, godownOnHand: 9900, totalOnHand: 10900 });
    const opening = await post("/movements", { stockItemId: stock.Sugar, type: "opening", store: "godown", quantity: 500, unitCost: 0.04 });
    expect(opening.body).toMatchObject({ onHand: 0, godownOnHand: 500 });
    // A movement with no store is the kitchen's.
    const plain = await post("/movements", { stockItemId: stock.Sugar, type: "opening", quantity: 50, unitCost: 0.04 });
    expect(plain.body).toMatchObject({ onHand: 50, godownOnHand: 500 });
    expect((await post("/movements", { stockItemId: stock.Sugar, type: "opening", store: "cellar", quantity: 5 })).status).toBe(400);
  });

  it("throws stock away from the godown, limited to what the godown holds", async () => {
    const tooMuch = await post("/disposals", { stockItemId: stock.Sugar, store: "godown", quantity: 600, reason: "expired" });
    expect(tooMuch.status).toBe(409);
    expect(tooMuch.body.message).toBe("Only 500 g of Sugar is in the godown");
    // The kitchen holds 50 g, so the same call for the kitchen is refused too, with its own wording.
    const kitchen = await post("/disposals", { stockItemId: stock.Sugar, quantity: 60, reason: "expired" });
    expect(kitchen.body.message).toBe("Only 50 g of Sugar is in stock");

    const ok = await post("/disposals", { stockItemId: stock.Sugar, store: "godown", quantity: 100, reason: "spoiled" });
    expect(ok.status).toBe(201);
    expect(ok.body.store).toBe("godown");
    expect(await row("Sugar")).toMatchObject({ onHand: 50, godownOnHand: 400 });
    const list = await api().get(inv("/disposals")).set(bearer(owner));
    expect(list.body.rows[0]).toMatchObject({ name: "Sugar", store: "godown", quantity: 100 });
  });
});

describe("moving stock between the stores", () => {
  it("moves stock from the godown to the kitchen, keeping the total", async () => {
    const res = await transfer({
      from: "godown",
      to: "kitchen",
      note: "For the weekend",
      lines: [
        { stockItemId: stock.Milk, quantity: 4000 },
        { stockItemId: stock.Sugar, quantity: 150 },
      ],
    });
    expect(res.status).toBe(201);
    expect(res.body.lines).toEqual([
      expect.objectContaining({ name: "Milk", quantity: 4000 }),
      expect.objectContaining({ name: "Sugar", quantity: 150 }),
    ]);
    expect(await row("Milk")).toMatchObject({ onHand: 5000, godownOnHand: 5900, totalOnHand: 10900 });
    expect(await row("Sugar")).toMatchObject({ onHand: 200, godownOnHand: 250, totalOnHand: 450 });

    // Two movements for each item, tied by one transfer.
    const legs = await StockMovement.find({ stockItemId: stock.Milk, type: "transfer" });
    expect(legs).toHaveLength(2);
    expect(legs.map((m) => `${m.store}:${m.quantity}`).sort()).toEqual(["godown:-4000", "kitchen:4000"]);
    expect(new Set(legs.map((m) => String(m.transferId))).size).toBe(1);
    expect(legs.every((m) => m.note === "For the weekend")).toBe(true);
  });

  it("can send stock back to the godown", async () => {
    const res = await transfer({ from: "kitchen", to: "godown", lines: [{ stockItemId: stock.Milk, quantity: 500 }] });
    expect(res.status).toBe(201);
    expect(await row("Milk")).toMatchObject({ onHand: 4500, godownOnHand: 6400, totalOnHand: 10900 });
  });

  it("refuses more than the source store holds, and bad requests", async () => {
    const tooMuch = await transfer({ from: "godown", to: "kitchen", lines: [{ stockItemId: stock.Milk, quantity: 7000 }] });
    expect(tooMuch.status).toBe(409);
    expect(tooMuch.body.message).toBe("Only 6400 ml of Milk is in the godown");
    const fromKitchen = await transfer({ from: "kitchen", to: "godown", lines: [{ stockItemId: stock.Milk, quantity: 5000 }] });
    expect(fromKitchen.body.message).toBe("Only 4500 ml of Milk is in the kitchen");
    // One short line stops the whole transfer: nothing moves.
    const mixed = await transfer({
      from: "godown",
      to: "kitchen",
      lines: [
        { stockItemId: stock.Sugar, quantity: 10 },
        { stockItemId: stock.Milk, quantity: 7000 },
      ],
    });
    expect(mixed.status).toBe(409);
    expect(await row("Sugar")).toMatchObject({ onHand: 200, godownOnHand: 250 });

    expect((await transfer({ from: "godown", to: "godown", lines: [{ stockItemId: stock.Milk, quantity: 1 }] })).status).toBe(400);
    expect((await transfer({ from: "godown", to: "kitchen", lines: [] })).status).toBe(400);
    expect((await transfer({ from: "godown", to: "kitchen", lines: [{ stockItemId: stock.Milk, quantity: 0 }] })).status).toBe(400);
    const twice = await transfer({
      from: "godown",
      to: "kitchen",
      lines: [
        { stockItemId: stock.Milk, quantity: 1 },
        { stockItemId: stock.Milk, quantity: 2 },
      ],
    });
    expect(twice.status).toBe(400);
    const gone = await transfer({ from: "godown", to: "kitchen", lines: [{ stockItemId: new Types.ObjectId().toString(), quantity: 1 }] });
    expect(gone.status).toBe(404);
  });

  it("lists what was moved, newest first, and shows both legs in the item's history", async () => {
    const list = await api().get(inv("/transfers")).set(bearer(owner));
    expect(list.status).toBe(200);
    expect(list.body.rows).toHaveLength(3);
    expect(list.body.rows[0]).toMatchObject({ name: "Milk", quantity: 500, from: "kitchen", to: "godown" });
    expect(list.body.rows.find((r: { name: string }) => r.name === "Sugar")).toMatchObject({
      quantity: 150,
      from: "godown",
      to: "kitchen",
      note: "For the weekend",
      value: 6,
    });

    const ledger = await api().get(inv(`/items/${stock.Milk}/movements`)).set(bearer(owner));
    const moves = ledger.body.movements.filter((m: { type: string }) => m.type === "transfer");
    expect(moves).toHaveLength(4);
    expect(moves.every((m: { store: string }) => ["kitchen", "godown"].includes(m.store))).toBe(true);
    expect(ledger.body.item).toMatchObject({ onHand: 4500, godownOnHand: 6400 });
  });

  it("needs the Inventory permission, and a view-only login cannot move stock", async () => {
    const manager = await loginAdmin("manager", "Manager@123");
    expect((await api().get(inv("/transfers")).set(bearer(manager))).status).toBe(403);
    expect(
      (
        await api()
          .post(inv("/transfers"))
          .set(bearer(manager))
          .send({ from: "godown", to: "kitchen", lines: [{ stockItemId: stock.Milk, quantity: 1 }] })
      ).status
    ).toBe(403);
  });

  it("leaves transfers out of the usage report", async () => {
    // Salt only ever moves between the stores: it did not run low, get used or get bought.
    const old = new Date(Date.now() - 3 * 86400000);
    await StockMovement.collection.insertOne({
      restaurantId: new Types.ObjectId(world.restaurantId),
      stockItemId: new Types.ObjectId(stock.Salt),
      type: "opening",
      quantity: 300,
      unitCost: 0.02,
      store: "godown",
      createdAt: old,
    });
    expect((await transfer({ from: "godown", to: "kitchen", lines: [{ stockItemId: stock.Salt, quantity: 100 }] })).status).toBe(201);
    const usage = await api().get(inv("/reports/usage")).set(bearer(owner));
    expect(usage.status).toBe(200);
    expect(usage.body.lines.map((l: { name: string }) => l.name)).not.toContain("Salt");
    // What was bought into the godown counts as bought, even though it never reached the kitchen shelf.
    expect(usage.body.lines.find((l: { name: string }) => l.name === "Milk")).toMatchObject({ purchased: 10000 });
  });
});

describe("what the godown means for alerts and sold-out dishes", () => {
  it("the running-low alert looks at the kitchen's stock only, whatever the godown holds", async () => {
    // Milk: 4500 ml in the kitchen, 6400 in the godown (10900 together).
    const set = (reorderLevel: number) =>
      api()
        .put(inv(`/items/${stock.Milk}`))
        .set(bearer(owner))
        .send({ name: "Milk", unit: "ml", purchaseUnit: "L", purchaseFactor: 1000, reorderLevel });
    const lowCount = async () => (await api().get("/api/dashboard/summary").set(bearer(owner))).body.lowStockItems;
    await set(4000);
    expect((await row("Milk")).low).toBe(false); // the kitchen has more than 4000
    expect(await lowCount()).toBe(0);
    await set(4500);
    expect((await row("Milk")).low).toBe(true); // at the level counts as low
    expect(await lowCount()).toBe(1);
    // The godown's 6400 would lift the total over this level, but the kitchen is still short.
    await set(8000);
    expect((await row("Milk")).low).toBe(true);
    expect(await lowCount()).toBe(1);
    // Moving stock over from the godown clears it.
    expect((await transfer({ from: "godown", to: "kitchen", lines: [{ stockItemId: stock.Milk, quantity: 4000 }] })).status).toBe(201);
    expect((await row("Milk")).low).toBe(false); // 8500 in the kitchen now
    expect(await lowCount()).toBe(0);
    expect((await transfer({ from: "kitchen", to: "godown", lines: [{ stockItemId: stock.Milk, quantity: 4000 }] })).status).toBe(201);
    await set(0);
  });

  it("orders use the kitchen's stock only, and a dish is sold out only when both stores are out", async () => {
    // 40 coffees use 6000 ml: the kitchen (4500) goes 1500 short, the godown is untouched.
    await counterOrder(owner, [{ foodItemId: world.food.coffee, quantity: 40 }]);
    expect(await row("Milk")).toMatchObject({ onHand: -1500, godownOnHand: 6400, totalOnHand: 4900 });
    expect(await FoodItem.findById(world.food.coffee)).toMatchObject({ isActive: true, soldOutByStock: false });

    // Throw the godown's milk away: nothing is left anywhere, so the dish goes off the menu.
    expect((await post("/disposals", { stockItemId: stock.Milk, store: "godown", quantity: 6400, reason: "spoiled" })).status).toBe(201);
    expect(await FoodItem.findById(world.food.coffee)).toMatchObject({ isActive: false, soldOutByStock: true });

    // Buying more into the godown brings it back, even though the kitchen shelf is still empty.
    await post("/purchases", { store: "godown", lines: [{ stockItemId: stock.Milk, quantity: 3, unitPrice: 60 }] });
    expect(await row("Milk")).toMatchObject({ onHand: -1500, godownOnHand: 3000, totalOnHand: 1500 });
    expect(await FoodItem.findById(world.food.coffee)).toMatchObject({ isActive: true, soldOutByStock: false });

    // Moving it over fixes the kitchen's count.
    expect((await transfer({ from: "godown", to: "kitchen", lines: [{ stockItemId: stock.Milk, quantity: 3000 }] })).status).toBe(201);
    expect(await row("Milk")).toMatchObject({ onHand: 1500, godownOnHand: 0 });
  });

  it("stock counts and syncs work on the kitchen's stock", async () => {
    const res = await post("/counts", { lines: [{ stockItemId: stock.Sugar, counted: 180 }] });
    expect(res.status).toBe(201);
    expect(res.body.lines[0]).toMatchObject({ expected: 200, counted: 180, variance: -20 });
    expect(await row("Sugar")).toMatchObject({ onHand: 180, godownOnHand: 250 });
  });
});
