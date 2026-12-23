import { beforeAll, describe, expect, it } from "vitest";

import FoodItem from "../src/models/FoodItem";
import OrderItem from "../src/models/OrderItem";
import StockMovement from "../src/models/StockMovement";
import { api, bearer, counterOrder, createWorld, loginAdmin, World } from "./fixtures";

let world: World;
let owner: string;
const stock: Record<string, string> = {};

beforeAll(async () => {
  world = await createWorld();
  owner = await loginAdmin();
});

const inv = (path: string) => `/api/inventory${path}`;
const onHand = async (name: string) => {
  const items = (await api().get(inv("/items")).set(bearer(owner))).body;
  return items.find((i: { name: string }) => i.name === name);
};
const cancelItem = (itemId: string) =>
  api().patch(`/api/orders/items/${itemId}/cancel`).set(bearer(owner)).send({ reason: "wrong_item" });

describe("stock items and recipes", () => {
  it("creates stock items and rejects duplicates", async () => {
    const items = [
      { name: "Milk", unit: "ml", purchaseUnit: "L", purchaseFactor: 1000, reorderLevel: 2000 },
      { name: "Decoction", unit: "ml", purchaseUnit: "L", purchaseFactor: 1000 },
      { name: "Dosa batter", unit: "g", purchaseUnit: "kg", purchaseFactor: 1000 },
      { name: "Oil", unit: "ml", purchaseUnit: "L", purchaseFactor: 1000 },
    ];
    for (const item of items) {
      const res = await api().post(inv("/items")).set(bearer(owner)).send(item);
      expect(res.status).toBe(201);
      stock[item.name] = res.body._id;
    }
    const dup = await api().post(inv("/items")).set(bearer(owner)).send({ name: "milk", unit: "ml" });
    expect(dup.status).toBe(409);
    expect(dup.body.message).toBe("A stock item called milk already exists");
  });

  it("saves recipes with modifier extras and validates options", async () => {
    const coffee = await api()
      .put(inv(`/recipes/${world.food.coffee}`))
      .set(bearer(owner))
      .send({
        lines: [
          { stockItemId: stock.Milk, quantity: 150, key: true },
          { stockItemId: stock.Decoction, quantity: 30 },
        ],
        modifierLines: [{ groupName: "Size", label: "Large", stockItemId: stock.Milk, quantity: 50 }],
      });
    expect(coffee.status).toBe(200);
    expect(coffee.body.recipe.lines).toHaveLength(2);

    const dosa = await api()
      .put(inv(`/recipes/${world.food.dosa}`))
      .set(bearer(owner))
      .send({
        lines: [
          { stockItemId: stock["Dosa batter"], quantity: 200, key: true },
          { stockItemId: stock.Oil, quantity: 10 },
        ],
      });
    expect(dosa.status).toBe(200);

    const bad = await api()
      .put(inv(`/recipes/${world.food.coffee}`))
      .set(bearer(owner))
      .send({
        lines: [{ stockItemId: stock.Milk, quantity: 150 }],
        modifierLines: [{ groupName: "Size", label: "Huge", stockItemId: stock.Milk, quantity: 50 }],
      });
    expect(bad.status).toBe(400);
    expect(bad.body.message).toBe("Size: Huge is not an option on Filter Coffee");

    const twice = await api()
      .put(inv(`/recipes/${world.food.vada}`))
      .set(bearer(owner))
      .send({
        lines: [
          { stockItemId: stock.Oil, quantity: 10 },
          { stockItemId: stock.Oil, quantity: 5 },
        ],
      });
    expect(twice.status).toBe(400);

    // Each stock item lists the dishes that use it.
    const milk = await onHand("Milk");
    expect(milk.usedIn).toEqual([
      expect.objectContaining({ name: "Filter Coffee", quantity: 150, key: true }),
      expect.objectContaining({ name: "Filter Coffee", quantity: 50, modifier: "Size: Large" }),
    ]);
    expect((await onHand("Oil")).usedIn).toEqual([expect.objectContaining({ name: "Masala Dosa", quantity: 10 })]);
  });

  it("keeps inventory to staff with the Inventory permission", async () => {
    const manager = await loginAdmin("manager", "Manager@123");
    expect((await api().get(inv("/items")).set(bearer(manager))).status).toBe(403);
  });
});

describe("purchases", () => {
  it("adds purchased stock in base units and sets the average cost", async () => {
    const vendor = await api().post(inv("/vendors")).set(bearer(owner)).send({ name: "Nandini Dairy" });
    expect(vendor.status).toBe(201);
    const res = await api()
      .post(inv("/purchases"))
      .set(bearer(owner))
      .send({
        vendorId: vendor.body._id,
        invoiceRef: "ND-101",
        lines: [
          { stockItemId: stock.Milk, quantity: 10, unitPrice: 60 },
          { stockItemId: stock.Decoction, quantity: 2, unitPrice: 200 },
          { stockItemId: stock["Dosa batter"], quantity: 5, unitPrice: 80 },
          { stockItemId: stock.Oil, quantity: 1, unitPrice: 150 },
        ],
      });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ vendorName: "Nandini Dairy", total: 1550 });
    expect(await onHand("Milk")).toMatchObject({ onHand: 10000, avgCost: 0.06, value: 600 });
    expect(await onHand("Decoction")).toMatchObject({ onHand: 2000, avgCost: 0.2 });

    const register = await api().get(inv("/purchases")).set(bearer(owner));
    expect(register.body.total).toBe(1550);
  });
});

describe("consumption follows the kitchen", () => {
  it("keeps recipe quantities typed in another unit to six decimals (2 eggs of an item counted in dozens)", async () => {
    // A dish and items of its own, so the recipes the later tests rely on are left alone.
    const egg = await api().post(inv("/items")).set(bearer(owner)).send({ name: "Egg", unit: "dozen" });
    const salt = await api().post(inv("/items")).set(bearer(owner)).send({ name: "Pinch of salt", unit: "kg" });
    const res = await api()
      .put(inv(`/recipes/${world.food.hidden}`))
      .set(bearer(owner))
      .send({
        lines: [
          { stockItemId: egg.body._id, quantity: 0.166667 },
          { stockItemId: salt.body._id, quantity: 0.0005 },
        ],
      });
    expect(res.status).toBe(200);
    expect(res.body.recipe.lines.map((l: { quantity: number }) => l.quantity)).toEqual([0.166667, 0.0005]);
    await api().put(inv(`/recipes/${world.food.hidden}`)).set(bearer(owner)).send({ lines: [], modifierLines: [] });
  });

  it("keeps vegetables as their own category, which can move to and from the ingredients", async () => {
    const made = await api()
      .post(inv("/items"))
      .set(bearer(owner))
      .send({ name: "Onion", unit: "kg", purchaseUnit: "", purchaseFactor: 1, category: "vegetable" });
    expect(made.status).toBe(201);
    expect(made.body.category).toBe("vegetable");

    const listed = await api().get(inv("/items")).set(bearer(owner));
    expect(listed.body.find((i: { name: string }) => i.name === "Onion").category).toBe("vegetable");

    // Vegetables take purchases like any item and can be used in a recipe.
    const bought = await api()
      .post(inv("/purchases"))
      .set(bearer(owner))
      .send({ lines: [{ stockItemId: made.body._id, quantity: 10, unitPrice: 30 }] });
    expect(bought.status).toBe(201);

    const moved = await api()
      .put(inv(`/items/${made.body._id}`))
      .set(bearer(owner))
      .send({ name: "Onion", unit: "kg", purchaseUnit: "", purchaseFactor: 1, category: "ingredient" });
    expect(moved.status).toBe(200);
    expect(moved.body.category).toBe("ingredient");
    expect(moved.body.onHand + moved.body.godownOnHand).toBe(10);

    const bad = await api()
      .post(inv("/items"))
      .set(bearer(owner))
      .send({ name: "Mystery", unit: "kg", category: "fruit" });
    expect(bad.status).toBe(400);
  });

  it("selling 10 filter coffees uses exactly the recipe amounts", async () => {
    await counterOrder(owner, [{ foodItemId: world.food.coffee, quantity: 10 }]);
    expect((await onHand("Milk")).onHand).toBe(8500);
    expect((await onHand("Decoction")).onHand).toBe(1700);
  });

  it("adds modifier extras", async () => {
    const orderId = await counterOrder(owner, [], "Large", { sendToKitchen: false });
    await api()
      .post(`/api/orders/${orderId}/items`)
      .set(bearer(owner))
      .send({
        items: [{ foodItemId: world.food.coffee, quantity: 2, modifiers: [{ groupName: "Size", label: "Large" }] }],
      });
    expect((await onHand("Milk")).onHand).toBe(8500);
    await api().post(`/api/orders/${orderId}/kot/print`).set(bearer(owner));
    expect((await onHand("Milk")).onHand).toBe(8100);
  });

  it("puts stock back when a sent item is cancelled before cooking", async () => {
    const orderId = await counterOrder(owner, [{ foodItemId: world.food.dosa, quantity: 1 }]);
    expect((await onHand("Dosa batter")).onHand).toBe(4800);
    const item = await OrderItem.findOne({ orderId });
    await cancelItem(item!._id.toString());
    expect((await onHand("Dosa batter")).onHand).toBe(5000);
    const types = (await StockMovement.find({ orderItemId: item!._id })).map((m) => m.type).sort();
    expect(types).toEqual(["consumption", "consumption", "reversal", "reversal"]);
  });

  it("records a cooked item that is cancelled as wastage", async () => {
    const orderId = await counterOrder(owner, [{ foodItemId: world.food.dosa, quantity: 1 }]);
    const item = await OrderItem.findOne({ orderId });
    await api().patch(`/api/orders/items/${item!._id}/preparing`).set(bearer(owner));
    await cancelItem(item!._id.toString());
    expect((await onHand("Dosa batter")).onHand).toBe(4800);

    const report = await api().get(inv("/reports/usage")).set(bearer(owner));
    const batter = report.body.lines.find((l: { name: string }) => l.name === "Dosa batter");
    expect(batter).toMatchObject({ purchased: 5000, consumed: 0, wasted: 200, wastedValue: 16 });
    const milk = report.body.lines.find((l: { name: string }) => l.name === "Milk");
    expect(milk).toMatchObject({ consumed: 1900, consumedValue: 114 });
  });

  it("treats cooked items on a cancelled order as wastage, and leaves a voided paid bill alone", async () => {
    const cancelled = await counterOrder(owner, [{ foodItemId: world.food.dosa, quantity: 1 }]);
    const item = await OrderItem.findOne({ orderId: cancelled });
    await api().patch(`/api/orders/items/${item!._id}/serve`).set(bearer(owner));
    await api().patch(`/api/orders/${cancelled}/cancel`).set(bearer(owner)).send({});
    expect((await onHand("Dosa batter")).onHand).toBe(4600);
    expect(await StockMovement.countDocuments({ orderItemId: item!._id, type: "wastage" })).toBe(2);

    const paid = await counterOrder(owner, [{ foodItemId: world.food.dosa, quantity: 1 }]);
    await api().patch(`/api/orders/${paid}/pay`).set(bearer(owner)).send({ paymentMethod: "cash" });
    await api().post(`/api/orders/${paid}/void`).set(bearer(owner)).send({ reason: "Test void" });
    expect((await onHand("Dosa batter")).onHand).toBe(4400);
  });
});

describe("average cost, counts and adjustments", () => {
  it("sets the cost to the latest purchase price", async () => {
    await api()
      .post(inv("/purchases"))
      .set(bearer(owner))
      .send({ lines: [{ stockItemId: stock.Milk, quantity: 5, unitPrice: 72 }] });
    const milk = await onHand("Milk");
    expect(milk.onHand).toBe(13100);
    expect(milk.avgCost).toBeCloseTo(0.072, 6);
  });

  it("records wastage with a reason and refuses it without one", async () => {
    const noReason = await api()
      .post(inv("/movements"))
      .set(bearer(owner))
      .send({ stockItemId: stock.Oil, type: "wastage", quantity: 50 });
    expect(noReason.status).toBe(400);
    expect(noReason.body.message).toBe("Add a reason for wastage or adjustments");
    const res = await api()
      .post(inv("/movements"))
      .set(bearer(owner))
      .send({ stockItemId: stock.Oil, type: "wastage", quantity: 50, note: "Spilled" });
    expect(res.status).toBe(201);
    expect(res.body.onHand).toBe(1000 - 10 * 3 - 50);
  });

  it("a stock count posts the variance so stock matches what was counted", async () => {
    const before = await onHand("Milk");
    const res = await api()
      .post(inv("/counts"))
      .set(bearer(owner))
      .send({
        note: "Night count",
        lines: [
          { stockItemId: stock.Milk, counted: 13000 },
          { stockItemId: stock.Oil, counted: 900 },
        ],
      });
    expect(res.status).toBe(201);
    const milkLine = res.body.lines.find((l: { name: string }) => l.name === "Milk");
    expect(milkLine).toMatchObject({ expected: 13100, counted: 13000, variance: -100 });
    expect(milkLine.value).toBeCloseTo(-100 * before.avgCost, 2);
    expect((await onHand("Milk")).onHand).toBe(13000);
    expect((await onHand("Oil")).onHand).toBe(900);

    const ledger = await api()
      .get(inv(`/items/${stock.Milk}/movements`))
      .set(bearer(owner));
    const sum = ledger.body.movements.reduce((s: number, m: { quantity: number }) => s + m.quantity, 0);
    expect(sum).toBe(13000);
  });

  it("saves the count of one item on its own and reports when each item was last counted", async () => {
    // Every item's newest count line is reported, whichever count it was in (Milk and Oil were counted together above).
    const first = await api().get(inv("/counts/latest")).set(bearer(owner));
    expect(first.status).toBe(200);
    const byId = (rows: { stockItemId: string; countedAt: string }[]) => new Map(rows.map((r) => [r.stockItemId, r]));
    expect(byId(first.body).get(stock.Oil)).toMatchObject({ counted: 900, variance: -20 });
    expect(byId(first.body).get(stock.Milk)).toMatchObject({ counted: 13000 });

    // A later count of Milk alone (at what the system already holds, so stock does not move).
    const milk = await onHand("Milk");
    const single = await api()
      .post(inv("/counts"))
      .set(bearer(owner))
      .send({ lines: [{ stockItemId: stock.Milk, counted: milk.onHand }] });
    expect(single.status).toBe(201);
    expect(single.body.lines).toHaveLength(1);
    expect(single.body.lines[0]).toMatchObject({ expected: milk.onHand, counted: milk.onHand, variance: 0 });
    expect((await onHand("Milk")).onHand).toBe(milk.onHand);

    const second = await api().get(inv("/counts/latest")).set(bearer(owner));
    const latest = byId(second.body);
    expect(latest.get(stock.Milk)).toMatchObject({ counted: milk.onHand, variance: 0 });
    expect(new Date(latest.get(stock.Milk)!.countedAt).getTime()).toBeGreaterThan(
      new Date(byId(first.body).get(stock.Milk)!.countedAt).getTime()
    );
    // Oil was not in the newer count, so its line is still the one from before.
    expect(latest.get(stock.Oil)).toMatchObject({ counted: 900, variance: -20 });
    // An item that was never counted is not listed.
    expect(second.body.every((r: { stockItemId: string }) => r.stockItemId !== stock.Decoction)).toBe(true);
    expect(second.body[0]).toEqual(
      expect.objectContaining({ stockItemId: expect.any(String), countedAt: expect.any(String), byName: expect.any(String) })
    );
  });

  it("lists past counts newest first, a few at a time on request", async () => {
    const all = await api().get(inv("/counts")).set(bearer(owner));
    expect(all.status).toBe(200);
    expect(all.body.length).toBeGreaterThanOrEqual(2);
    expect(all.body[0].lines).toHaveLength(1); // the single-item count saved above is the newest
    const one = await api().get(inv("/counts?limit=1")).set(bearer(owner));
    expect(one.body).toHaveLength(1);
    expect(one.body[0]._id).toBe(all.body[0]._id);
    expect((await api().get(inv("/counts?limit=0")).set(bearer(owner))).status).toBe(400);
    expect((await api().get(inv("/counts?limit=301")).set(bearer(owner))).status).toBe(400);
    expect((await api().get(inv("/counts?limit=")).set(bearer(owner))).status).toBe(200);
  });

  it("refuses to change the unit of an item that has stock", async () => {
    const res = await api()
      .put(inv(`/items/${stock.Oil}`))
      .set(bearer(owner))
      .send({ name: "Oil", unit: "g", purchaseUnit: "L", purchaseFactor: 1000 });
    expect(res.status).toBe(409);
  });
});

describe("alerts, sold out and food cost", () => {
  it("counts items at or below their reorder level on the dashboard", async () => {
    await api()
      .put(inv(`/items/${stock.Milk}`))
      .set(bearer(owner))
      .send({ name: "Milk", unit: "ml", purchaseUnit: "L", purchaseFactor: 1000, reorderLevel: 20000 });
    const summary = await api().get("/api/dashboard/summary").set(bearer(owner));
    expect(summary.body.lowStockItems).toBe(1);
    expect((await onHand("Milk")).low).toBe(true);
  });

  it("marks a dish sold out when a key ingredient runs out and brings it back after a purchase", async () => {
    expect((await api().put(inv("/settings")).set(bearer(owner)).send({ autoSoldOut: true })).status).toBe(200);
    const batter = (await onHand("Dosa batter")).onHand;
    await api()
      .post(inv("/movements"))
      .set(bearer(owner))
      .send({ stockItemId: stock["Dosa batter"], type: "wastage", quantity: batter, note: "Batter turned sour" });
    let dosa = await FoodItem.findById(world.food.dosa);
    expect(dosa).toMatchObject({ isActive: false, soldOutByStock: true });
    const menu = await api().get("/api/menu");
    const names = menu.body.flatMap((c: { subcategories: { foodItems: { name: string }[] }[] }) =>
      c.subcategories.flatMap((s) => s.foodItems.map((f) => f.name))
    );
    expect(names).not.toContain("Masala Dosa");

    await api()
      .post(inv("/purchases"))
      .set(bearer(owner))
      .send({ lines: [{ stockItemId: stock["Dosa batter"], quantity: 2, unitPrice: 80 }] });
    dosa = await FoodItem.findById(world.food.dosa);
    expect(dosa).toMatchObject({ isActive: true, soldOutByStock: false });
  });

  it("shows each dish's recipe cost against its price", async () => {
    const recipes = await api().get(inv("/recipes")).set(bearer(owner));
    const coffee = recipes.body.find((r: { name: string }) => r.name === "Filter Coffee");
    const milk = await onHand("Milk");
    const expected = Math.round((150 * milk.avgCost + 30 * 0.2) * 100) / 100;
    expect(coffee.cost).toBe(expected);
    expect(coffee.costPercent).toBe(Math.round((expected / 100) * 100 * 100) / 100);
    expect(recipes.body.find((r: { name: string }) => r.name === "Medu Vada").recipe).toBeNull();
  });
});

describe("deleting stock items", () => {
  it("permanently deletes an item that has no history and isn't used in a recipe", async () => {
    const created = await api().post(inv("/items")).set(bearer(owner)).send({ name: "Sugar", unit: "g" });
    expect(created.status).toBe(201);

    const res = await api().delete(inv(`/items/${created.body._id}`)).set(bearer(owner));
    expect(res.status).toBe(204);

    const items = await api().get(inv("/items")).set(bearer(owner));
    expect(items.body.map((i: { name: string }) => i.name)).not.toContain("Sugar");
  });

  it("refuses to delete an item that has stock history", async () => {
    const res = await api().delete(inv(`/items/${stock.Oil}`)).set(bearer(owner));
    expect(res.status).toBe(409);
    expect(res.body.message).toMatch(/stock history/);
    expect((await onHand("Oil")).name).toBe("Oil");
  });

  it("refuses to delete an item that's used in a recipe", async () => {
    const created = await api().post(inv("/items")).set(bearer(owner)).send({ name: "Ghee", unit: "g" });
    await api()
      .put(inv(`/recipes/${world.food.vada}`))
      .set(bearer(owner))
      .send({ lines: [{ stockItemId: created.body._id, quantity: 5, key: false }] });

    const res = await api().delete(inv(`/items/${created.body._id}`)).set(bearer(owner));
    expect(res.status).toBe(409);
    expect(res.body.message).toMatch(/Medu Vada/);
  });

  it("404s deleting a stock item that doesn't exist", async () => {
    const res = await api().delete(inv(`/items/${stock.Oil.slice(0, -3)}abc`)).set(bearer(owner));
    expect(res.status).toBe(404);
  });
});

describe("disposal", () => {
  it("takes stock off with a reason, lists it with its value, and refuses more than is in stock", async () => {
    const id = (await api().post(inv("/items")).set(bearer(owner)).send({ name: "Curd", unit: "g" })).body._id;
    await api().post(inv("/movements")).set(bearer(owner)).send({ stockItemId: id, type: "opening", quantity: 1000, unitCost: 0.1 });

    const post = (body: object) => api().post(inv("/disposals")).set(bearer(owner)).send({ stockItemId: id, ...body });
    expect((await post({ quantity: 200 })).status).toBe(400);
    expect((await post({ quantity: 0, reason: "expired" })).status).toBe(400);
    expect((await post({ quantity: 5000, reason: "expired" })).status).toBe(409);

    const ok = await post({ quantity: 300, reason: "spoiled", note: "Fridge was off" });
    expect(ok.status).toBe(201);
    expect(ok.body).toMatchObject({ name: "Curd", quantity: 300, reason: "spoiled", value: 30 });
    expect((await onHand("Curd")).onHand).toBe(700);

    const list = await api().get(inv("/disposals")).set(bearer(owner));
    expect(list.status).toBe(200);
    expect(list.body.rows[0]).toMatchObject({ name: "Curd", quantity: 300, reason: "spoiled", note: "Fridge was off" });
    expect(list.body.totalValue).toBeGreaterThanOrEqual(30);

    const ledger = await api().get(inv(`/items/${id}/movements`)).set(bearer(owner));
    expect(ledger.body.movements.some((m: { type: string }) => m.type === "disposal")).toBe(true);
  });
});

describe("disposables used by orders", () => {
  it("keeps plates and cups apart from ingredients and takes them off by the order rules", async () => {
    const make = async (name: string) =>
      (await api().post(inv("/items")).set(bearer(owner)).send({ name, unit: "pcs", category: "disposable" })).body._id as string;
    const plate = await make("Paper plate");
    const bag = await make("Carry bag");
    const stockIn = (id: string) =>
      api().post(inv("/movements")).set(bearer(owner)).send({ stockItemId: id, type: "opening", quantity: 100, unitCost: 2 });
    await stockIn(plate);
    await stockIn(bag);
    expect((await onHand("Paper plate")).category).toBe("disposable");

    // Rules can only use disposable items.
    const rule = (stockItemId: string, per: string, quantity: number, orderTypes = ["takeaway"]) => ({
      stockItemId,
      per,
      quantity,
      orderTypes,
    });
    const ingredient = stock.Milk;
    expect(
      (await api().put(inv("/disposable-rules")).set(bearer(owner)).send({ rules: [rule(ingredient, "dish", 1)] })).status
    ).toBe(400);
    const saved = await api()
      .put(inv("/disposable-rules"))
      .set(bearer(owner))
      .send({ rules: [rule(plate, "dish", 1), rule(bag, "order", 1)] });
    expect(saved.status).toBe(200);
    expect((await api().get(inv("/disposable-rules")).set(bearer(owner))).body.rules).toHaveLength(2);

    // A takeaway order of 3 dishes: 3 plates, and one bag once, even when a second round goes out.
    const orderId = await counterOrder(owner, [{ foodItemId: world.food.dosa, quantity: 3 }]);
    expect((await onHand("Paper plate")).onHand).toBe(97);
    expect((await onHand("Carry bag")).onHand).toBe(99);
    await api().post(`/api/orders/${orderId}/items`).set(bearer(owner)).send({ items: [{ foodItemId: world.food.dosa, quantity: 2 }] });
    await api().post(`/api/orders/${orderId}/kot/print`).set(bearer(owner));
    expect((await onHand("Paper plate")).onHand).toBe(95);
    expect((await onHand("Carry bag")).onHand).toBe(99);
  });

  it("moves an item between Stock, Vegetables and Disposables, but not a disposable that a rule still uses", async () => {
    const made = await api()
      .post(inv("/items"))
      .set(bearer(owner))
      .send({ name: "Foil box", unit: "pcs", category: "ingredient" });
    const id = made.body._id as string;
    const body = (category: string) => ({ name: "Foil box", unit: "pcs", purchaseUnit: "", purchaseFactor: 1, category });

    const toDisposable = await api().put(inv(`/items/${id}`)).set(bearer(owner)).send(body("disposable"));
    expect(toDisposable.status).toBe(200);
    expect(toDisposable.body.category).toBe("disposable");

    // Used by an order rule: it can't leave the Disposables tab.
    const rule = { stockItemId: id, per: "order", quantity: 1, orderTypes: ["takeaway"] };
    expect((await api().put(inv("/disposable-rules")).set(bearer(owner)).send({ rules: [rule] })).status).toBe(200);
    const refused = await api().put(inv(`/items/${id}`)).set(bearer(owner)).send(body("vegetable"));
    expect(refused.status).toBe(409);
    expect(refused.body.message).toContain("What an order uses");
    expect((await onHand("Foil box")).category).toBe("disposable");

    // Once the rule is gone it can move.
    await api().put(inv("/disposable-rules")).set(bearer(owner)).send({ rules: [] });
    const moved = await api().put(inv(`/items/${id}`)).set(bearer(owner)).send(body("vegetable"));
    expect(moved.status).toBe(200);
    expect(moved.body.category).toBe("vegetable");
  });
});

describe("sync stock by count and value", () => {
  it("sets the stock to the current count and the cost from the value, and refuses a value with no count", async () => {
    const id = (await api().post(inv("/items")).set(bearer(owner)).send({ name: "Tissue box", unit: "pcs" })).body._id;
    await api().post(inv("/movements")).set(bearer(owner)).send({ stockItemId: id, type: "opening", quantity: 10, unitCost: 5 });
    const sync = (lines: object[], note?: string) => api().post(inv("/sync")).set(bearer(owner)).send({ lines, note });

    expect((await sync([{ stockItemId: id }])).status).toBe(400);
    expect((await sync([{ stockItemId: id, counted: 0, value: 50 }])).body.message).toMatch(/needs a count above zero/);

    // 8 counted, worth 80 in all: the cost becomes 10 each.
    const both = await sync([{ stockItemId: id, counted: 8, value: 80 }], "Month end");
    expect(both.status).toBe(200);
    expect(both.body).toMatchObject({ counted: 1, costsChanged: 1 });
    const item = await onHand("Tissue box");
    expect(item.onHand).toBe(8);
    expect(item.avgCost).toBe(10);
    expect(item.value).toBe(80);

    // Value only: the count stays, the cost changes.
    expect((await sync([{ stockItemId: id, value: 40 }])).status).toBe(200);
    const after = await onHand("Tissue box");
    expect(after.onHand).toBe(8);
    expect(after.avgCost).toBe(5);
  });
});

describe("cancelling some plates of a line", () => {
  it("keeps the rest of the line, puts back only the stock of the cancelled plates, and needs a reason after the KOT", async () => {
    const before = (await onHand("Dosa batter")).onHand as number;
    const orderId = await counterOrder(owner, [{ foodItemId: world.food.dosa, quantity: 3 }]);
    expect(((await onHand("Dosa batter")).onHand as number) - before).toBe(-600);
    const detail = async () => (await api().get(`/api/orders/${orderId}`).set(bearer(owner))).body;
    const line = (await detail()).items[0];

    const noReason = await api().patch(`/api/orders/items/${line._id}/cancel`).set(bearer(owner)).send({ quantity: 1 });
    expect(noReason.status).toBe(400);
    expect((await api().patch(`/api/orders/items/${line._id}/cancel`).set(bearer(owner)).send({ quantity: 5, reason: "wrong_item" })).status).toBe(400);

    const res = await api().patch(`/api/orders/items/${line._id}/cancel`).set(bearer(owner)).send({ quantity: 1, reason: "wrong_item" });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: "cancelled", quantity: 1, cancelReason: "wrong_item" });

    const after = await detail();
    const live = after.items.filter((i: { status: string }) => i.status !== "cancelled");
    expect(live).toHaveLength(1);
    expect(live[0]).toMatchObject({ _id: line._id, quantity: 2, kotRound: 1 });
    expect(live[0].total).toBe(live[0].unitPrice * 2);
    expect(after.totals.subtotal).toBe(live[0].unitPrice * 2);
    // Only the cancelled plate's batter came back (200 of 600).
    expect(((await onHand("Dosa batter")).onHand as number) - before).toBe(-400);

    // Then cancel one more, one by one.
    expect((await api().patch(`/api/orders/items/${line._id}/cancel`).set(bearer(owner)).send({ quantity: 1, reason: "quality" })).status).toBe(200);
    expect(((await onHand("Dosa batter")).onHand as number) - before).toBe(-200);
    // The last plate: no quantity cancels the whole line.
    expect((await api().patch(`/api/orders/items/${line._id}/cancel`).set(bearer(owner)).send({ reason: "quality" })).status).toBe(200);
    expect(((await onHand("Dosa batter")).onHand as number) - before).toBe(0);
  });
});

describe("cancelling a whole order", () => {
  it("puts back the stock of dishes still waiting when an order is cancelled, and writes off only the ones being cooked", async () => {
    const id = await counterOrder(owner, [
      { foodItemId: world.food.coffee, quantity: 1 },
      { foodItemId: world.food.dosa, quantity: 1 },
    ]);
    const items = await OrderItem.find({ orderId: id });
    const waiting = items.find((i) => i.foodName === "Filter Coffee")!;
    const cooking = items.find((i) => i.foodName === "Masala Dosa")!;
    await api().patch(`/api/orders/items/${cooking._id}/preparing`).set(bearer(owner));

    expect((await api().patch(`/api/orders/${id}/cancel`).set(bearer(owner)).send({})).status).toBe(200);

    // Every dish is cancelled now, so the handler had to be told which ones were already cooking.
    expect((await OrderItem.find({ orderId: id })).every((i) => i.status === "cancelled")).toBe(true);
    const count = (item: typeof waiting, type: string) => StockMovement.countDocuments({ orderItemId: item._id, type });
    expect(await count(waiting, "reversal")).toBe(2);
    expect(await count(waiting, "wastage")).toBe(0);
    expect(await count(cooking, "reversal")).toBe(2);
    expect(await count(cooking, "wastage")).toBe(2);
  });
});
