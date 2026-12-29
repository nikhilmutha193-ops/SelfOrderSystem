import { beforeAll, describe, expect, it } from "vitest";

import AuditLog from "../src/models/AuditLog";
import FoodItem from "../src/models/FoodItem";
import StockItem from "../src/models/StockItem";
import { chooseDishCost } from "../src/utils/dishCost";
import { api, bearer, counterOrder, createWorld, loginAdmin, loginChef, World } from "./fixtures";

let world: World;
let owner: string;
let flour: string;

const recipes = () => api().get("/api/inventory/recipes").set(bearer(owner));
const rowOf = async (foodId: string) =>
  (await recipes()).body.find((r: { foodItemId: string }) => r.foodItemId === foodId);
const setCost = (foodId: string, body: object, token = owner) =>
  api().put(`/api/inventory/recipes/${foodId}/cost`).set(bearer(token)).send(body);

beforeAll(async () => {
  world = await createWorld();
  owner = await loginAdmin();
  const item = await api()
    .post("/api/inventory/items")
    .set(bearer(owner))
    .send({ name: "Flour", unit: "g", purchaseUnit: "kg", purchaseFactor: 1000 });
  flour = item.body._id;
  // Flour costs ₹0.5 a gram.
  await StockItem.updateOne({ _id: flour }, { $set: { avgCost: 0.5 } });
});

describe("which cost a dish uses", () => {
  it("takes the recipe cost unless the dish is set to its own cost, and falls back to the own cost without a recipe", () => {
    expect(chooseDishCost({ recipe: 30, manual: 45 })).toEqual({ cost: 30, source: "recipe" });
    expect(chooseDishCost({ mode: "recipe", recipe: 30, manual: 45 })).toEqual({ cost: 30, source: "recipe" });
    expect(chooseDishCost({ mode: "manual", recipe: 30, manual: 45 })).toEqual({ cost: 45, source: "manual" });
    expect(chooseDishCost({ recipe: null, manual: 45 })).toEqual({ cost: 45, source: "manual" });
    expect(chooseDishCost({ mode: "manual", recipe: null, manual: 45 })).toEqual({ cost: 45, source: "manual" });
    // "Own cost" with nothing typed is no cost at all, so the recipe still counts.
    expect(chooseDishCost({ mode: "manual", recipe: 30, manual: null })).toEqual({ cost: 30, source: "recipe" });
    expect(chooseDishCost({ recipe: null, manual: null })).toBeNull();
    // Zero is a real cost (a free glass of water), not "not set".
    expect(chooseDishCost({ recipe: null, manual: 0 })).toEqual({ cost: 0, source: "manual" });
  });
});

describe("a dish's own cost next to its recipe cost", () => {
  it("starts with no cost at all", async () => {
    expect(await rowOf(world.food.vada)).toMatchObject({
      recipe: null,
      recipeCost: null,
      manualCost: null,
      costMode: "recipe",
      cost: 0,
      costSource: null,
      costPercent: null,
    });
  });

  it("gives a dish with no recipe a cost and a food cost percent from its own cost", async () => {
    const res = await setCost(world.food.vada, { costPrice: 21, costMode: "recipe" });
    expect(res.status).toBe(200);
    // Vada sells for ₹60.
    expect(res.body).toMatchObject({ recipeCost: null, manualCost: 21, cost: 21, costSource: "manual", costPercent: 35 });
    expect(await rowOf(world.food.vada)).toMatchObject({ manualCost: 21, costSource: "manual" });
    expect((await FoodItem.findById(world.food.vada))!.costPrice).toBe(21);
  });

  it("keeps both costs for a dish with a recipe and uses the one it is set to", async () => {
    // 60 g of flour at ₹0.5 = ₹30 a plate for a dish that sells at ₹120.
    const saved = await api().put(`/api/inventory/recipes/${world.food.dosa}`).set(bearer(owner)).send({ lines: [{ stockItemId: flour, quantity: 60 }] });
    expect(saved.status).toBe(200);
    expect(await rowOf(world.food.dosa)).toMatchObject({ recipeCost: 30, manualCost: null, cost: 30, costSource: "recipe", costPercent: 25 });

    // An own cost typed next to the recipe does not change what counts while the dish uses its recipe.
    const kept = await setCost(world.food.dosa, { costPrice: 48, costMode: "recipe" });
    expect(kept.body).toMatchObject({ recipeCost: 30, manualCost: 48, costMode: "recipe", cost: 30, costSource: "recipe", costPercent: 25 });

    // Switched to its own cost, the recipe cost is still shown but the own cost counts.
    const own = await setCost(world.food.dosa, { costPrice: 48, costMode: "manual" });
    expect(own.body).toMatchObject({ recipeCost: 30, manualCost: 48, costMode: "manual", cost: 48, costSource: "manual", costPercent: 40 });

    // The recipe follows the stock cost, so it moves when the flour does; the own cost does not.
    await StockItem.updateOne({ _id: flour }, { $set: { avgCost: 0.6 } });
    expect(await rowOf(world.food.dosa)).toMatchObject({ recipeCost: 36, cost: 48, costSource: "manual" });
    await StockItem.updateOne({ _id: flour }, { $set: { avgCost: 0.5 } });

    // Taking the own cost off puts the dish back on its recipe.
    const cleared = await setCost(world.food.dosa, { costPrice: null, costMode: "recipe" });
    expect(cleared.status).toBe(200);
    expect(cleared.body).toMatchObject({ manualCost: null, costMode: "recipe", cost: 30, costSource: "recipe" });
    const stored = await FoodItem.findById(world.food.dosa).lean();
    expect(stored!.costPrice).toBeUndefined();
  });

  it("refuses a bad cost and an unknown dish, and only lets inventory staff save one", async () => {
    expect((await setCost(world.food.coffee, { costPrice: -1, costMode: "recipe" })).status).toBe(400);
    expect((await setCost(world.food.coffee, { costPrice: "abc", costMode: "recipe" })).status).toBe(400);
    expect((await setCost(world.food.coffee, { costPrice: 10, costMode: "sometimes" })).status).toBe(400);
    const empty = await setCost(world.food.coffee, { costPrice: null, costMode: "manual" });
    expect(empty.status).toBe(400);
    expect(empty.body.message).toBe("Enter your own cost first, or choose the recipe cost");
    expect((await setCost("64b000000000000000000000", { costPrice: 10, costMode: "recipe" })).status).toBe(404);
    expect((await api().put(`/api/inventory/recipes/${world.food.coffee}/cost`).send({ costPrice: 10, costMode: "recipe" })).status).toBe(401);
    expect((await setCost(world.food.coffee, { costPrice: 10, costMode: "recipe" }, await loginChef())).status).toBe(403);
    expect(await rowOf(world.food.coffee)).toMatchObject({ manualCost: null });
  });

  it("is audited", async () => {
    await setCost(world.food.coffee, { costPrice: 35.555, costMode: "manual" });
    const entry = await AuditLog.findOne({ action: "inventory.dishCost" }).sort({ createdAt: -1 });
    expect(entry!.summary).toBe("Set the own cost of Filter Coffee to ₹35.56 per plate (used for food cost)");
    expect(await rowOf(world.food.coffee)).toMatchObject({ manualCost: 35.56, cost: 35.56 });
    await setCost(world.food.coffee, { costPrice: null, costMode: "recipe" });
    const cleared = await AuditLog.findOne({ action: "inventory.dishCost" }).sort({ createdAt: -1 });
    expect(cleared!.summary).toBe("Took off the own cost of Filter Coffee; its cost comes from the recipe");
  });
});

describe("menu engineering with an own cost", () => {
  it("works out the margin of a dish from its own cost, with or without a recipe", async () => {
    // Vada (no recipe, own cost 21) and dosa (recipe 30, set to its own cost 48).
    await setCost(world.food.dosa, { costPrice: 48, costMode: "manual" });
    const orderId = await counterOrder(owner, [
      { foodItemId: world.food.vada, quantity: 2 },
      { foodItemId: world.food.dosa, quantity: 1 },
    ]);
    expect((await api().patch(`/api/orders/${orderId}/pay`).set(bearer(owner)).send({ paymentMethod: "cash" })).status).toBe(200);

    const res = await api().get("/api/analytics/menu-engineering?days=7").set(bearer(owner));
    expect(res.status).toBe(200);
    const byName = Object.fromEntries(res.body.dishes.map((d: { name: string }) => [d.name, d]));
    expect(byName["Medu Vada"]).toMatchObject({ cost: 21, margin: 39 });
    expect(byName["Masala Dosa"]).toMatchObject({ cost: 48, margin: 72 });
    // The coffee has neither a recipe nor an own cost: it can't be classified.
    expect(byName["Filter Coffee"]).toMatchObject({ cost: null, class: "unknown" });

    // Back on the recipe, the dosa's cost is the recipe's.
    await setCost(world.food.dosa, { costPrice: 48, costMode: "recipe" });
    const again = await api().get("/api/analytics/menu-engineering?days=7").set(bearer(owner));
    expect(again.body.dishes.find((d: { name: string }) => d.name === "Masala Dosa")).toMatchObject({ cost: 30, margin: 90 });
  });
});
