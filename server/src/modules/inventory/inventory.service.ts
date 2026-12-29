import { Types } from "mongoose";

import { RequestContext } from "../../core/context";
import { withTransaction } from "../../core/transaction";
import { IRecipe } from "../../models/Recipe";
import { IStockItem, StockUnit } from "../../models/StockItem";
import { StockStore } from "../../models/StockMovement";
import { writeAudit } from "../../utils/audit";
import { businessDateLabel, getBusinessDayRangeForDate } from "../../utils/businessDay";
import { chooseDishCost, hasManualCost } from "../../utils/dishCost";
import { HttpError } from "../../utils/httpError";
import { levelFor } from "../../utils/permissions";
import { InventoryRepository, NewMovement } from "./inventory.repository";
import {
  CountInput,
  DisposableRulesInput,
  DisposalInput,
  DishCostInput,
  MovementInput,
  PurchaseInput,
  RecipeInput,
  StockItemInput,
  SyncInput,
  TransferInput,
  VendorInput,
} from "./inventory.schema";

const round2 = (n: number) => Math.round(n * 100) / 100;
const round3 = (n: number) => Math.round(n * 1000) / 1000;
const round6 = (n: number) => Math.round(n * 1e6) / 1e6;
/** How a unit reads in messages and on purchase lines. */
const UNIT_LABEL: Record<StockUnit, string> = {
  g: "g",
  kg: "kg",
  ml: "ml",
  l: "L",
  pcs: "pcs",
  dozen: "dozen",
  packet: "packets",
  box: "boxes",
  bottle: "bottles",
  can: "cans",
  tray: "trays",
  bunch: "bunches",
};

function isDuplicate(err: unknown): boolean {
  return (err as { code?: number }).code === 11000;
}

function staffName(ctx: RequestContext) {
  return ctx.admin?.username;
}

const STORE_LABEL: Record<StockStore, string> = { kitchen: "kitchen", godown: "godown" };

/**
 * What this login may do with the godown (Admin Users → Godown): none hides it completely (its stock, history, moves
 * and settings), view shows it, edit also changes it. The owner has full access, and logins saved before the godown
 * had its own access inherit their Inventory level (see `effectivePermissions`).
 */
export function godownAccess(ctx: RequestContext): "none" | "view" | "edit" {
  return levelFor(ctx.admin, "godown") ?? "none";
}

function assertGodown(ctx: RequestContext, level: "view" | "edit") {
  const have = godownAccess(ctx);
  if (have === "edit" || (level === "view" && have === "view")) return;
  throw new HttpError(
    403,
    have === "none" ? "You don't have access to the godown" : "You can only view the godown, not change it"
  );
}

/** A stock row as this login may see it: the godown's stock is left out (zero) when it has no access to the godown. */
function visibleRow<T extends { onHand: number; godownOnHand: number; godownValue: number; totalOnHand: number }>(
  ctx: RequestContext,
  row: T
): T {
  return godownAccess(ctx) === "none" ? { ...row, godownOnHand: 0, godownValue: 0, totalOnHand: row.onHand } : row;
}

/**
 * An item with its stock. `onHand` is the kitchen's (what orders, counts and syncs work with); the godown's is
 * `godownOnHand` and both together `totalOnHand`. The running-low alert looks at the kitchen's stock only, so it
 * rings when the shelf the kitchen works from is short, which is when stock has to be moved over from the godown (or
 * bought). The godown's stock never hides it.
 */
function stockRow(item: IStockItem, kitchen: number, godown = 0) {
  const inKitchen = round3(kitchen);
  const inGodown = round3(godown);
  const total = round3(inKitchen + inGodown);
  return {
    ...item,
    onHand: inKitchen,
    godownOnHand: inGodown,
    totalOnHand: total,
    low: item.isActive && item.reorderLevel > 0 && inKitchen <= item.reorderLevel,
    value: round2(Math.max(inKitchen, 0) * item.avgCost),
    godownValue: round2(Math.max(inGodown, 0) * item.avgCost),
  };
}

/** The item with its stock in both stores as they are now (the godown's left out for a login that may not see it). */
async function stockRowOf(ctx: RequestContext, repo: InventoryRepository, item: IStockItem) {
  const { kitchen, godown } = await repo.onHandByStore([item._id]);
  const id = item._id.toString();
  return visibleRow(ctx, stockRow(item, kitchen.get(id) ?? 0, godown.get(id) ?? 0));
}

/** Every stock item with the dishes whose recipe uses it (and the extras a modifier option adds). */
export async function listStock(ctx: RequestContext) {
  const repo = new InventoryRepository(ctx.restaurantId);
  const [items, onHand, recipes, foods] = await Promise.all([
    repo.listStockItems(),
    repo.onHandByStore(),
    repo.listRecipes(),
    repo.listFoods(),
  ]);
  const foodById = new Map(foods.map((f) => [f._id.toString(), f]));
  const usedIn = new Map<
    string,
    { foodItemId: string; name: string; isActive: boolean; quantity: number; key: boolean; modifier?: string }[]
  >();
  const add = (stockItemId: string, row: { foodItemId: string; name: string; isActive: boolean; quantity: number; key: boolean; modifier?: string }) =>
    usedIn.set(stockItemId, [...(usedIn.get(stockItemId) ?? []), row]);
  for (const recipe of recipes) {
    const food = foodById.get(recipe.foodItemId.toString());
    if (!food) continue;
    const base = { foodItemId: food._id.toString(), name: food.name, isActive: food.isActive };
    for (const line of recipe.lines) {
      add(line.stockItemId.toString(), { ...base, quantity: line.quantity, key: !!line.key });
    }
    for (const line of recipe.modifierLines ?? []) {
      add(line.stockItemId.toString(), {
        ...base,
        quantity: line.quantity,
        key: false,
        modifier: `${line.groupName}: ${line.label}`,
      });
    }
  }
  return items.map((item) => ({
    ...visibleRow(
      ctx,
      stockRow(item, onHand.kitchen.get(item._id.toString()) ?? 0, onHand.godown.get(item._id.toString()) ?? 0)
    ),
    usedIn: (usedIn.get(item._id.toString()) ?? []).sort((a, b) => a.name.localeCompare(b.name)),
  }));
}

export async function lowStockCount(restaurantId: string) {
  const repo = new InventoryRepository(restaurantId);
  const [items, onHand] = await Promise.all([repo.listStockItems(), repo.onHandByStore()]);
  return items.filter(
    (item) =>
      stockRow(item, onHand.kitchen.get(item._id.toString()) ?? 0, onHand.godown.get(item._id.toString()) ?? 0).low
  ).length;
}

export async function createStockItem(ctx: RequestContext, input: StockItemInput) {
  try {
    const item = await new InventoryRepository(ctx.restaurantId).createStockItem(input);
    return stockRow(item.toObject(), 0);
  } catch (err) {
    if (isDuplicate(err)) throw new HttpError(409, `A stock item called ${input.name} already exists`);
    throw err;
  }
}

export async function updateStockItem(ctx: RequestContext, id: string, input: StockItemInput) {
  const repo = new InventoryRepository(ctx.restaurantId);
  const item = await repo.findStockItem(id);
  if (!item) throw new HttpError(404, "Stock item not found");
  if (item.unit !== input.unit && (await repo.onHand([item._id], undefined, "all")).get(id)) {
    throw new HttpError(409, "The unit can't change while the item has stock. Adjust it to zero first.");
  }
  // A disposable that an order rule still takes off stock stays on the Disposables tab until the rule is removed.
  if (item.category === "disposable" && input.category && input.category !== "disposable") {
    const { rules } = await getDisposableRules(ctx);
    if (rules.some((r) => r.stockItemId.toString() === id)) {
      throw new HttpError(
        409,
        `${item.name} is used in "What an order uses" on the Disposables tab. Remove that rule before moving it to another tab.`
      );
    }
  }
  item.set(input);
  try {
    await item.save();
  } catch (err) {
    if (isDuplicate(err)) throw new HttpError(409, `A stock item called ${input.name} already exists`);
    throw err;
  }
  return stockRowOf(ctx, repo, item.toObject());
}

/**
 * A real delete, not the "isActive: false" soft-hide - only allowed when nothing depends on this
 * item, since stock-on-hand and recipe costs are both derived from records that reference it by
 * id. Deleting it out from under a purchase/count/wastage entry or a dish's recipe would corrupt
 * that math, so either of those blocks the delete instead.
 */
export async function deleteStockItem(ctx: RequestContext, id: string) {
  const repo = new InventoryRepository(ctx.restaurantId);
  const item = await repo.findStockItem(id);
  if (!item) throw new HttpError(404, "Stock item not found");

  if (await repo.hasMovements(id)) {
    throw new HttpError(
      409,
      `${item.name} has stock history (purchases, counts or adjustments) and can't be deleted. Turn off "Active" instead to remove it from lists while keeping its records.`
    );
  }
  const recipe = await repo.recipeUsingItem(item._id);
  if (recipe) {
    const food = await repo.findFood(recipe.foodItemId.toString());
    throw new HttpError(
      409,
      `${item.name} is used in ${food?.name ?? "a dish"}'s recipe and can't be deleted. Remove it from that recipe first.`
    );
  }

  await repo.deleteStockItem(id);
  await writeAudit(ctx, "inventory.item.delete", `Deleted stock item ${item.name}`);
}

export async function postMovement(ctx: RequestContext, input: MovementInput) {
  const repo = new InventoryRepository(ctx.restaurantId);
  const item = await repo.findStockItem(input.stockItemId);
  if (!item) throw new HttpError(404, "Stock item not found");
  const store: StockStore = input.store ?? "kitchen";
  if (store === "godown") assertGodown(ctx, "edit");

  const quantity = round3(input.type === "wastage" ? -Math.abs(input.quantity) : input.quantity);
  if (input.type === "opening" && input.unitCost != null) {
    item.avgCost = round6(input.unitCost);
    await item.save();
  }
  await repo.insertMovements([
    {
      stockItemId: item._id,
      type: input.type,
      quantity,
      unitCost: input.type === "opening" && input.unitCost != null ? input.unitCost : item.avgCost,
      store,
      note: input.note || undefined,
      byName: staffName(ctx),
    },
  ]);
  await refreshSoldOut(ctx.restaurantId);
  if (input.type !== "opening") {
    await writeAudit(
      ctx,
      `inventory.${input.type}`,
      `${input.type === "wastage" ? "Wasted" : "Adjusted"} ${item.name} by ${quantity} ${UNIT_LABEL[item.unit]}${store === "godown" ? " in the godown" : ""}: ${input.note}`
    );
  }
  return stockRowOf(ctx, repo, item.toObject());
}

export async function createDisposal(ctx: RequestContext, input: DisposalInput) {
  const repo = new InventoryRepository(ctx.restaurantId);
  const item = await repo.findStockItem(input.stockItemId);
  if (!item) throw new HttpError(404, "Stock item not found");
  const store: StockStore = input.store ?? "kitchen";
  if (store === "godown") assertGodown(ctx, "edit");
  const current = (await repo.onHand([item._id], undefined, store)).get(item._id.toString()) ?? 0;
  const quantity = round3(input.quantity);
  if (quantity > current + 0.0005) {
    throw new HttpError(
      409,
      store === "godown"
        ? `Only ${round3(current)} ${UNIT_LABEL[item.unit]} of ${item.name} is in the godown`
        : `Only ${round3(current)} ${UNIT_LABEL[item.unit]} of ${item.name} is in stock`
    );
  }
  const [movement] = await repo.insertMovements([
    {
      stockItemId: item._id,
      type: "disposal",
      quantity: -quantity,
      unitCost: item.avgCost,
      store,
      reason: input.reason,
      note: input.note || undefined,
      byName: staffName(ctx),
    },
  ]);
  await refreshSoldOut(ctx.restaurantId);
  await writeAudit(
    ctx,
    "inventory.disposal",
    `Disposed ${quantity} ${UNIT_LABEL[item.unit]} of ${item.name}${store === "godown" ? " from the godown" : ""} (${input.reason})${input.note ? `: ${input.note}` : ""}`
  );
  return {
    _id: movement._id,
    store,
    stockItemId: item._id,
    name: item.name,
    unit: item.unit,
    quantity,
    value: round2(quantity * item.avgCost),
    reason: input.reason,
    note: input.note || "",
    byName: staffName(ctx),
    createdAt: movement.createdAt,
  };
}

export async function listDisposals(ctx: RequestContext, from?: string, to?: string) {
  const repo = new InventoryRepository(ctx.restaurantId);
  const range = await dateRange(repo, from, to);
  const [movements, items] = await Promise.all([repo.disposalsBetween(range.start, range.end), repo.listStockItems()]);
  const byId = new Map(items.map((i) => [i._id.toString(), i]));
  const hideGodown = godownAccess(ctx) === "none";
  const rows = movements
    .filter((m) => !(hideGodown && m.store === "godown"))
    .map((m) => {
      const item = byId.get(m.stockItemId.toString());
      const quantity = round3(Math.abs(m.quantity));
      return {
        _id: m._id,
        store: m.store ?? "kitchen",
        stockItemId: m.stockItemId,
        name: item?.name ?? "Deleted item",
        unit: item?.unit ?? "pcs",
        quantity,
        value: round2(quantity * m.unitCost),
        reason: m.reason ?? "other",
        note: m.note ?? "",
        byName: m.byName ?? "",
        createdAt: m.createdAt,
      };
    });
  return { from: range.from, to: range.to, rows, totalValue: round2(rows.reduce((s, r) => s + r.value, 0)) };
}

export async function itemLedger(ctx: RequestContext, id: string) {
  const repo = new InventoryRepository(ctx.restaurantId);
  const item = await repo.findStockItem(id);
  if (!item) throw new HttpError(404, "Stock item not found");
  const [movements, row] = await Promise.all([repo.movementsForItem(id, 200), stockRowOf(ctx, repo, item.toObject())]);
  // A login with no access to the godown sees the kitchen's story only.
  const visible = godownAccess(ctx) === "none" ? movements.filter((m) => m.store !== "godown") : movements;
  return { item: row, movements: visible };
}

function recipeCost(recipe: IRecipe | undefined, stock: Map<string, IStockItem>) {
  if (!recipe) return 0;
  return round2(
    recipe.lines.reduce((sum, line) => sum + line.quantity * (stock.get(line.stockItemId.toString())?.avgCost ?? 0), 0)
  );
}

type RecipeFood = {
  _id: Types.ObjectId;
  name: string;
  price: number;
  isActive: boolean;
  soldOutByStock?: boolean;
  modifierGroups?: unknown[];
  costPrice?: number | null;
  costMode?: "recipe" | "manual" | null;
};

/**
 * One dish with its recipe and its cost. A dish has two costs: the one worked out from its recipe (`recipeCost`, null
 * without a recipe) and the owner's own typed cost (`manualCost`); `costMode` says which counts when both exist, and
 * `cost` / `costSource` / `costPercent` are the one in use (`cost` is 0 and `costSource` null when neither is known).
 */
function recipeRow(food: RecipeFood, recipe: IRecipe | undefined, stock: Map<string, IStockItem>) {
  const fromRecipe = recipe ? recipeCost(recipe, stock) : null;
  const manualCost = hasManualCost(food.costPrice) ? food.costPrice : null;
  const costMode = food.costMode === "manual" ? "manual" : "recipe";
  const used = chooseDishCost({ mode: costMode, manual: manualCost, recipe: fromRecipe });
  return {
    foodItemId: food._id,
    name: food.name,
    price: food.price,
    isActive: food.isActive,
    soldOutByStock: food.soldOutByStock ?? false,
    modifierGroups: food.modifierGroups ?? [],
    recipe: recipe ? { lines: recipe.lines, modifierLines: recipe.modifierLines } : null,
    recipeCost: fromRecipe,
    manualCost,
    costMode,
    cost: used?.cost ?? 0,
    costSource: used?.source ?? null,
    costPercent: used && food.price > 0 ? round2((used.cost / food.price) * 100) : null,
  };
}

export async function listRecipes(ctx: RequestContext) {
  const repo = new InventoryRepository(ctx.restaurantId);
  const [foods, recipes, items] = await Promise.all([repo.listFoods(), repo.listRecipes(), repo.listStockItems()]);
  const stock = new Map(items.map((i) => [i._id.toString(), i]));
  const recipeOf = new Map(recipes.map((r) => [r.foodItemId.toString(), r]));
  return foods.map((food) => recipeRow(food, recipeOf.get(food._id.toString()), stock));
}

/**
 * Saves a dish's own cost per plate and which cost counts. "Use my own cost" needs a cost to use; clearing the cost
 * puts the dish back on its recipe.
 */
export async function setDishCost(ctx: RequestContext, foodItemId: string, input: DishCostInput) {
  const repo = new InventoryRepository(ctx.restaurantId);
  const food = await repo.findFood(foodItemId);
  if (!food) throw new HttpError(404, "Food item not found");
  const costPrice = input.costPrice === null ? null : round2(input.costPrice);
  if (input.costMode === "manual" && costPrice === null) {
    throw new HttpError(400, "Enter your own cost first, or choose the recipe cost");
  }
  await repo.setFoodCost(foodItemId, costPrice, costPrice === null ? "recipe" : input.costMode);
  await writeAudit(
    ctx,
    "inventory.dishCost",
    costPrice === null
      ? `Took off the own cost of ${food.name}; its cost comes from the recipe`
      : `Set the own cost of ${food.name} to ₹${costPrice} per plate (${input.costMode === "manual" ? "used for food cost" : "recipe cost is used when there is a recipe"})`
  );
  return (await listRecipes(ctx)).find((r) => r.foodItemId.toString() === foodItemId);
}

export async function saveRecipe(ctx: RequestContext, foodItemId: string, input: RecipeInput) {
  const repo = new InventoryRepository(ctx.restaurantId);
  const food = await repo.findFood(foodItemId);
  if (!food) throw new HttpError(404, "Food item not found");

  const ids = [...input.lines, ...input.modifierLines].map((l) => l.stockItemId);
  if (new Set(input.lines.map((l) => l.stockItemId)).size !== input.lines.length) {
    throw new HttpError(400, "Each ingredient can appear only once in a recipe");
  }
  const found = await repo.findStockItems(ids);
  if (new Set(found.map((i) => i._id.toString())).size !== new Set(ids).size) {
    throw new HttpError(404, "One of these ingredients no longer exists");
  }
  for (const line of input.modifierLines) {
    const group = food.modifierGroups?.find((g) => g.name === line.groupName);
    if (!group?.options.some((o) => o.label === line.label)) {
      throw new HttpError(400, `${line.groupName}: ${line.label} is not an option on ${food.name}`);
    }
  }

  if (input.lines.length === 0 && input.modifierLines.length === 0) {
    await repo.deleteRecipe(foodItemId);
  } else {
    await repo.saveRecipe(foodItemId, {
      lines: input.lines.map((l) => ({
        stockItemId: new Types.ObjectId(l.stockItemId),
        quantity: round6(l.quantity),
        key: l.key,
      })),
      modifierLines: input.modifierLines.map((l) => ({
        groupName: l.groupName,
        label: l.label,
        stockItemId: new Types.ObjectId(l.stockItemId),
        quantity: round6(l.quantity),
      })),
    });
  }
  await refreshSoldOut(ctx.restaurantId);
  return (await listRecipes(ctx)).find((r) => r.foodItemId.toString() === foodItemId);
}

export async function listVendors(ctx: RequestContext) {
  return new InventoryRepository(ctx.restaurantId).listVendors();
}

export async function createVendor(ctx: RequestContext, input: VendorInput) {
  try {
    return await new InventoryRepository(ctx.restaurantId).createVendor(input);
  } catch (err) {
    if (isDuplicate(err)) throw new HttpError(409, `A vendor called ${input.name} already exists`);
    throw err;
  }
}

export async function updateVendor(ctx: RequestContext, id: string, input: VendorInput) {
  const vendor = await new InventoryRepository(ctx.restaurantId).findVendor(id);
  if (!vendor) throw new HttpError(404, "Vendor not found");
  vendor.set(input);
  try {
    await vendor.save();
  } catch (err) {
    if (isDuplicate(err)) throw new HttpError(409, `A vendor called ${input.name} already exists`);
    throw err;
  }
  return vendor;
}

async function dateRange(repo: InventoryRepository, from?: string, to?: string) {
  const restaurant = await repo.findRestaurant("dayEndTime timezone");
  const today = businessDateLabel(new Date(), restaurant?.dayEndTime, restaurant?.timezone);
  const start = from ?? to ?? today;
  const end = to ?? start;
  if (start > end) throw new HttpError(400, "The start date must be on or before the end date");
  return {
    from: start,
    to: end,
    start: getBusinessDayRangeForDate(start, restaurant?.dayEndTime, restaurant?.timezone).start,
    end: getBusinessDayRangeForDate(end, restaurant?.dayEndTime, restaurant?.timezone).end,
  };
}

export async function createPurchase(ctx: RequestContext, input: PurchaseInput) {
  const repo = new InventoryRepository(ctx.restaurantId);
  const items = await repo.findStockItems(input.lines.map((l) => l.stockItemId));
  const stock = new Map(items.map((i) => [i._id.toString(), i]));
  if (input.lines.some((l) => !stock.has(l.stockItemId)))
    throw new HttpError(404, "One of these stock items no longer exists");
  const vendor = input.vendorId ? await repo.findVendor(input.vendorId) : null;
  if (input.vendorId && !vendor) throw new HttpError(404, "Vendor not found");
  const purchasedAt = input.purchasedOn ? (await dateRange(repo, input.purchasedOn)).start : new Date();
  // With a godown, every purchase goes into it; the kitchen is stocked by moving stock over from there.
  const godownOn = (await repo.findRestaurant("inventorySettings"))?.inventorySettings?.godown ?? false;
  if (input.store === "godown") assertGodown(ctx, "edit");
  if (godownOn && input.store === "kitchen") {
    throw new HttpError(
      400,
      "Purchases go into the godown. Move what the kitchen needs over from the Godown tab."
    );
  }
  const store: StockStore = input.store ?? (godownOn ? "godown" : "kitchen");

  const lines = input.lines.map((line) => {
    const item = stock.get(line.stockItemId)!;
    return {
      stockItemId: item._id,
      name: item.name,
      quantity: round3(line.quantity),
      purchaseUnit: item.purchaseUnit && item.purchaseFactor > 1 ? item.purchaseUnit : UNIT_LABEL[item.unit],
      unitPrice: round2(line.unitPrice),
      amount: round2(line.quantity * line.unitPrice),
    };
  });
  const total = round2(lines.reduce((sum, l) => sum + l.amount, 0));

  const purchase = await withTransaction(async (session) => {
    const onHand = await repo.onHand(
      items.map((i) => i._id),
      session,
      store
    );
    const running = new Map(
      items.map((i) => [i._id.toString(), { qty: Math.max(onHand.get(i._id.toString()) ?? 0, 0), avg: i.avgCost }])
    );
    const created = await repo.createPurchase(
      {
        vendorId: vendor?._id ?? null,
        vendorName: vendor?.name ?? "",
        invoiceRef: input.invoiceRef,
        purchasedAt,
        lines,
        total,
        store,
        byName: staffName(ctx),
      },
      session
    );
    const movements: NewMovement[] = [];
    for (const line of lines) {
      const item = stock.get(line.stockItemId.toString())!;
      const baseQty = round3(line.quantity * item.purchaseFactor);
      const unitCost = round6(line.unitPrice / item.purchaseFactor);
      const state = running.get(item._id.toString())!;
      // The latest purchase price is the item's cost, so its value follows the Purchases tab.
      state.avg = unitCost;
      state.qty += baseQty;
      movements.push({
        stockItemId: item._id,
        type: "purchase",
        quantity: baseQty,
        unitCost,
        store,
        purchaseId: created._id,
        note: input.invoiceRef ? `Invoice ${input.invoiceRef}` : undefined,
        byName: staffName(ctx),
      });
    }
    await repo.insertMovements(movements, session);
    for (const [id, state] of running) await repo.setAvgCost(new Types.ObjectId(id), state.avg, session);
    return created;
  });

  await refreshSoldOut(ctx.restaurantId);
  await writeAudit(
    ctx,
    "inventory.purchase",
    `Recorded purchase${vendor ? ` from ${vendor.name}` : ""}${input.invoiceRef ? ` (${input.invoiceRef})` : ""} for ₹${total.toFixed(2)}${store === "godown" ? " into the godown" : ""}`
  );
  return purchase;
}

/**
 * Deletes a purchase and takes what it added back out of the store it went into, so the count is as if it was never
 * recorded. Refused when that stock is no longer there (it was used, thrown away or moved), because the count would
 * go below zero. The item's cost goes back to the previous purchase's price when this was the one that set it.
 */
export async function deletePurchase(ctx: RequestContext, id: string) {
  const repo = new InventoryRepository(ctx.restaurantId);
  const purchase = await repo.findPurchase(id);
  if (!purchase) throw new HttpError(404, "Purchase not found");
  const store: StockStore = purchase.store ?? "kitchen";

  await withTransaction(async (session) => {
    const movements = await repo.purchaseMovements(purchase._id, session);
    const added = new Map<string, { quantity: number; unitCost: number }>();
    for (const m of movements) {
      const key = m.stockItemId.toString();
      // The last line of an item is the one that set its cost when the purchase was recorded.
      added.set(key, { quantity: (added.get(key)?.quantity ?? 0) + m.quantity, unitCost: m.unitCost });
    }
    const ids = [...added.keys()];
    const [items, onHand] = await Promise.all([
      repo.findStockItems(ids),
      repo.onHand(
        ids.map((i) => new Types.ObjectId(i)),
        session,
        store
      ),
    ]);
    const byId = new Map(items.map((i) => [i._id.toString(), i]));
    for (const [itemId, { quantity }] of added) {
      const item = byId.get(itemId);
      const have = onHand.get(itemId) ?? 0;
      if (item && have < quantity - 0.0005) {
        // A login that may not see the godown is not told what it holds.
        throw new HttpError(
          409,
          store === "godown" && godownAccess(ctx) === "none"
            ? `Can't delete this purchase: some of what it added of ${item.name} was already used, thrown away or moved.`
            : `Can't delete this purchase: it added ${round3(quantity)} ${UNIT_LABEL[item.unit]} of ${item.name}, but only ${round3(Math.max(have, 0))} ${UNIT_LABEL[item.unit]} is ${store === "godown" ? "in the godown" : "in stock"} now (the rest was used, thrown away or moved).`
        );
      }
    }
    if ((await repo.deletePurchase(purchase._id, session)) === 0) throw new HttpError(404, "Purchase not found");
    await repo.deletePurchaseMovements(purchase._id, session);
    for (const [itemId, { unitCost }] of added) {
      const item = byId.get(itemId);
      if (!item || round6(item.avgCost) !== round6(unitCost)) continue; // the cost has moved on since: leave it
      const previous = await repo.latestPurchaseCost(item._id, session);
      if (previous !== null) await repo.setAvgCost(item._id, previous, session);
    }
  });

  await refreshSoldOut(ctx.restaurantId);
  await writeAudit(
    ctx,
    "inventory.purchase.delete",
    `Deleted purchase${purchase.vendorName ? ` from ${purchase.vendorName}` : ""}${purchase.invoiceRef ? ` (${purchase.invoiceRef})` : ""} of ₹${purchase.total.toFixed(2)} and took its stock back out of the ${store === "godown" ? "godown" : "kitchen"}`
  );
}

export async function listPurchases(ctx: RequestContext, from?: string, to?: string) {
  const repo = new InventoryRepository(ctx.restaurantId);
  const range = await dateRange(repo, from, to);
  const found = await repo.listPurchases(range.start, range.end);
  // Where a purchase was put is godown data: a login with no access to the godown does not see it.
  const purchases = godownAccess(ctx) === "none" ? found.map((p) => ({ ...p, store: undefined })) : found;
  return { from: range.from, to: range.to, purchases, total: round2(purchases.reduce((s, p) => s + p.total, 0)) };
}

export async function createCount(ctx: RequestContext, input: CountInput) {
  const repo = new InventoryRepository(ctx.restaurantId);
  if (new Set(input.lines.map((l) => l.stockItemId)).size !== input.lines.length) {
    throw new HttpError(400, "Each item can be counted only once");
  }
  const items = await repo.findStockItems(input.lines.map((l) => l.stockItemId));
  const stock = new Map(items.map((i) => [i._id.toString(), i]));
  if (input.lines.some((l) => !stock.has(l.stockItemId)))
    throw new HttpError(404, "One of these stock items no longer exists");

  const count = await withTransaction(async (session) => {
    const onHand = await repo.onHand(
      items.map((i) => i._id),
      session
    );
    const lines = input.lines.map((line) => {
      const item = stock.get(line.stockItemId)!;
      const expected = round3(onHand.get(line.stockItemId) ?? 0);
      const variance = round3(line.counted - expected);
      return {
        stockItemId: item._id,
        name: item.name,
        unit: item.unit,
        expected,
        counted: round3(line.counted),
        variance,
        value: round2(variance * item.avgCost),
      };
    });
    const created = await repo.createCount(
      {
        countedAt: new Date(),
        note: input.note,
        lines,
        varianceValue: round2(lines.reduce((s, l) => s + l.value, 0)),
        byName: staffName(ctx),
      },
      session
    );
    await repo.insertMovements(
      lines
        .filter((l) => l.variance !== 0)
        .map((l) => ({
          stockItemId: l.stockItemId,
          type: "adjustment" as const,
          quantity: l.variance,
          unitCost: stock.get(l.stockItemId.toString())!.avgCost,
          countId: created._id,
          note: "Stock count",
          byName: staffName(ctx),
        })),
      session
    );
    return created;
  });

  await refreshSoldOut(ctx.restaurantId);
  await writeAudit(
    ctx,
    "inventory.count",
    `Recorded a stock count of ${count.lines.length} items (variance ₹${count.varianceValue.toFixed(2)})`
  );
  return count;
}

/**
 * Sync stock with what is really there. Each line gives the current count, the value of that stock in rupees, or both.
 * The value sets the average cost (value / count); the count is saved as one stock count, whose difference from the
 * stock now is posted as an adjustment, so the stock equals the count.
 */
export async function syncStock(ctx: RequestContext, input: SyncInput) {
  const repo = new InventoryRepository(ctx.restaurantId);
  if (new Set(input.lines.map((l) => l.stockItemId)).size !== input.lines.length) {
    throw new HttpError(400, "Each item can be synced only once");
  }
  const items = await repo.findStockItems(input.lines.map((l) => l.stockItemId));
  const stock = new Map(items.map((i) => [i._id.toString(), i]));
  if (input.lines.some((l) => !stock.has(l.stockItemId))) {
    throw new HttpError(404, "One of these stock items no longer exists");
  }
  const onHand = await repo.onHand(items.map((i) => i._id));

  // The cost goes first, so the difference in count is posted at the new cost.
  let costsChanged = 0;
  for (const line of input.lines) {
    if (line.value === undefined) continue;
    const item = stock.get(line.stockItemId)!;
    const target = line.counted ?? onHand.get(line.stockItemId) ?? 0;
    if (target <= 0) throw new HttpError(400, `${item.name}: a value needs a count above zero`);
    const avgCost = round6(line.value / target);
    if (avgCost !== item.avgCost) {
      await repo.setAvgCost(item._id, avgCost);
      costsChanged += 1;
    }
  }
  const counted = input.lines.filter((l) => l.counted !== undefined);
  const count =
    counted.length > 0
      ? await createCount(ctx, {
          note: input.note || "Stock sync",
          lines: counted.map((l) => ({ stockItemId: l.stockItemId, counted: l.counted! })),
        })
      : null;
  await writeAudit(
    ctx,
    "inventory.sync",
    `Synced stock: ${counted.length} count(s), ${costsChanged} value(s) changed${input.note ? ` (${input.note})` : ""}`
  );
  return { counted: counted.length, costsChanged, variance: count?.varianceValue ?? 0 };
}

export async function listCounts(ctx: RequestContext, limit = 30) {
  return new InventoryRepository(ctx.restaurantId).listCounts(limit);
}

/** When each item was last counted, what was counted and how far it was off: the Stock count tab shows it on the item. */
export async function lastCounts(ctx: RequestContext) {
  const rows = await new InventoryRepository(ctx.restaurantId).latestCountLines();
  return rows.map((row) => ({
    stockItemId: row._id.toString(),
    countedAt: row.countedAt,
    expected: row.expected,
    counted: row.counted,
    variance: row.variance,
    byName: row.byName ?? "",
  }));
}

export async function usageReport(ctx: RequestContext, from?: string, to?: string) {
  const repo = new InventoryRepository(ctx.restaurantId);
  const range = await dateRange(repo, from, to);
  const [rows, items] = await Promise.all([repo.usageBetween(range.start, range.end), repo.listStockItems()]);
  const byItem = new Map<
    string,
    {
      purchased: number;
      consumed: number;
      wasted: number;
      adjusted: number;
      consumedValue: number;
      wastedValue: number;
    }
  >();
  for (const row of rows) {
    const key = row._id.stockItemId.toString();
    const entry = byItem.get(key) ?? {
      purchased: 0,
      consumed: 0,
      wasted: 0,
      adjusted: 0,
      consumedValue: 0,
      wastedValue: 0,
    };
    if (row._id.type === "purchase") entry.purchased += row.qty;
    if (row._id.type === "consumption" || row._id.type === "reversal") {
      entry.consumed -= row.qty;
      entry.consumedValue -= row.value;
    }
    if (row._id.type === "wastage") {
      entry.wasted -= row.qty;
      entry.wastedValue -= row.value;
    }
    if (row._id.type === "adjustment" || row._id.type === "opening") entry.adjusted += row.qty;
    byItem.set(key, entry);
  }
  const lines = items
    .filter((item) => byItem.has(item._id.toString()))
    .map((item) => {
      const e = byItem.get(item._id.toString())!;
      return {
        stockItemId: item._id,
        name: item.name,
        unit: item.unit,
        purchased: round3(e.purchased),
        consumed: round3(e.consumed),
        wasted: round3(e.wasted),
        adjusted: round3(e.adjusted),
        consumedValue: round2(e.consumedValue),
        wastedValue: round2(e.wastedValue),
      };
    });
  return {
    from: range.from,
    to: range.to,
    lines,
    consumedValue: round2(lines.reduce((s, l) => s + l.consumedValue, 0)),
    wastedValue: round2(lines.reduce((s, l) => s + l.wastedValue, 0)),
  };
}

export async function getSettings(ctx: RequestContext) {
  const restaurant = await new InventoryRepository(ctx.restaurantId).findRestaurant("inventorySettings");
  return {
    autoSoldOut: restaurant?.inventorySettings?.autoSoldOut ?? false,
    godown: restaurant?.inventorySettings?.godown ?? false,
    // What this login may do with the godown (Admin Users → Godown), so the screen can hide it.
    godownAccess: godownAccess(ctx),
  };
}

export async function updateSettings(ctx: RequestContext, patch: { autoSoldOut?: boolean; godown?: boolean }) {
  if (patch.godown !== undefined) assertGodown(ctx, "edit");
  await new InventoryRepository(ctx.restaurantId).updateInventorySettings(patch);
  if (patch.autoSoldOut !== undefined) {
    await refreshSoldOut(ctx.restaurantId, true);
    await writeAudit(ctx, "inventory.settings", `Turned automatic sold-out ${patch.autoSoldOut ? "on" : "off"}`);
  }
  if (patch.godown !== undefined) {
    await writeAudit(ctx, "inventory.settings", `Turned the godown (backup store) ${patch.godown ? "on" : "off"}`);
  }
  return getSettings(ctx);
}

/**
 * Moves stock between the kitchen and the godown, usually from the godown to the kitchen. Each item is two movements
 * tied by one `transferId`: out of one store, into the other, at the item's current cost. Nothing is bought, used or
 * lost, so the usage report leaves transfers out, and the item's total stock does not change.
 */
export async function createTransfer(ctx: RequestContext, input: TransferInput) {
  assertGodown(ctx, "edit");
  if (input.from === input.to) throw new HttpError(400, "Choose two different stores to move stock between");
  const repo = new InventoryRepository(ctx.restaurantId);
  const ids = input.lines.map((l) => l.stockItemId);
  if (new Set(ids).size !== ids.length) throw new HttpError(400, "Each item can be moved only once at a time");
  const items = await repo.findStockItems(ids);
  const stock = new Map(items.map((i) => [i._id.toString(), i]));
  if (ids.some((id) => !stock.has(id))) throw new HttpError(404, "One of these stock items no longer exists");

  const transferId = new Types.ObjectId();
  await withTransaction(async (session) => {
    const have = await repo.onHand(
      items.map((i) => i._id),
      session,
      input.from
    );
    for (const line of input.lines) {
      const item = stock.get(line.stockItemId)!;
      const available = have.get(line.stockItemId) ?? 0;
      if (round3(line.quantity) > available + 0.0005) {
        throw new HttpError(
          409,
          `Only ${round3(Math.max(available, 0))} ${UNIT_LABEL[item.unit]} of ${item.name} is in the ${STORE_LABEL[input.from]}`
        );
      }
    }
    const movements: NewMovement[] = input.lines.flatMap((line) => {
      const item = stock.get(line.stockItemId)!;
      const quantity = round3(line.quantity);
      const base = {
        stockItemId: item._id,
        type: "transfer" as const,
        unitCost: item.avgCost,
        transferId,
        note: input.note || undefined,
        byName: staffName(ctx),
      };
      return [
        { ...base, store: input.from, quantity: -quantity },
        { ...base, store: input.to, quantity },
      ];
    });
    await repo.insertMovements(movements, session);
  });

  await writeAudit(
    ctx,
    "inventory.transfer",
    `Moved ${input.lines.length} item${input.lines.length === 1 ? "" : "s"} from the ${STORE_LABEL[input.from]} to the ${STORE_LABEL[input.to]}: ${input.lines
      .map((l) => `${stock.get(l.stockItemId)!.name} ${round3(l.quantity)} ${UNIT_LABEL[stock.get(l.stockItemId)!.unit]}`)
      .join(", ")}`
  );
  return {
    transferId,
    from: input.from,
    to: input.to,
    lines: input.lines.map((l) => {
      const item = stock.get(l.stockItemId)!;
      return { stockItemId: item._id, name: item.name, unit: item.unit, quantity: round3(l.quantity) };
    }),
  };
}

/** Stock moved between the stores in a period, newest first: one row per item moved. */
export async function listTransfers(ctx: RequestContext, from?: string, to?: string) {
  assertGodown(ctx, "view");
  const repo = new InventoryRepository(ctx.restaurantId);
  const range = await dateRange(repo, from, to);
  const [movements, items] = await Promise.all([repo.transfersBetween(range.start, range.end), repo.listStockItems()]);
  const byId = new Map(items.map((i) => [i._id.toString(), i]));
  const rows = movements.map((m) => {
    const item = byId.get(m.stockItemId.toString());
    const into: StockStore = m.store ?? "kitchen";
    return {
      _id: m._id,
      transferId: m.transferId ?? null,
      stockItemId: m.stockItemId,
      name: item?.name ?? "Deleted item",
      unit: item?.unit ?? "pcs",
      quantity: round3(m.quantity),
      value: round2(m.quantity * m.unitCost),
      from: (into === "godown" ? "kitchen" : "godown") as StockStore,
      to: into,
      note: m.note ?? "",
      byName: m.byName ?? "",
      createdAt: m.createdAt,
    };
  });
  return { from: range.from, to: range.to, rows };
}

export async function refreshSoldOut(restaurantId: string, restoreWhenOff = false) {
  const repo = new InventoryRepository(restaurantId);
  const restaurant = await repo.findRestaurant("inventorySettings");
  const enabled = restaurant?.inventorySettings?.autoSoldOut ?? false;
  const soldOut = await repo.soldOutFoods();
  if (!enabled) {
    if (restoreWhenOff && soldOut.length) await repo.restoreFoods(soldOut.map((f) => f._id));
    return;
  }
  const recipes = await repo.listRecipes();
  const keyIds = [
    ...new Set(recipes.flatMap((r) => r.lines.filter((l) => l.key).map((l) => l.stockItemId.toString()))),
  ];
  // A key ingredient is only out when neither the kitchen nor the godown has any (the godown's can be moved over).
  const onHand = keyIds.length
    ? await repo.onHand(
        keyIds.map((id) => new Types.ObjectId(id)),
        undefined,
        "all"
      )
    : new Map<string, number>();
  const outOfStock = (recipe: IRecipe) =>
    recipe.lines.some((l) => l.key && (onHand.get(l.stockItemId.toString()) ?? 0) <= 0);
  const recipeOf = new Map(recipes.map((r) => [r.foodItemId.toString(), r]));

  const toSoldOut = recipes.filter(outOfStock).map((r) => r.foodItemId);
  const toRestore = soldOut
    .filter((f) => {
      const recipe = recipeOf.get(f._id.toString());
      return !recipe || !outOfStock(recipe);
    })
    .map((f) => f._id);
  if (toSoldOut.length) await repo.markSoldOut(toSoldOut);
  if (toRestore.length) await repo.restoreFoods(toRestore);
}

export async function consumeForKot(restaurantId: string, itemIds: string[]) {
  const repo = new InventoryRepository(restaurantId);
  const orderItems = (await repo.findOrderItems(itemIds)).filter((i) => i.status !== "cancelled" && i.foodItemId);
  if (orderItems.length === 0) return;
  const componentIds = orderItems.flatMap((i) =>
    (i.components ?? []).flatMap((c) => (c.foodItemId ? [c.foodItemId] : []))
  );
  const recipes = await repo.findRecipesForFoods([...orderItems.map((i) => i.foodItemId!), ...componentIds]);
  if (recipes.length === 0) return;
  const recipeOf = new Map(recipes.map((r) => [r.foodItemId.toString(), r]));
  const stockIds = [
    ...new Set(recipes.flatMap((r) => [...r.lines, ...r.modifierLines].map((l) => l.stockItemId.toString()))),
  ];
  const stock = new Map((await repo.findStockItems(stockIds)).map((i) => [i._id.toString(), i]));

  const movements: NewMovement[] = [];
  for (const item of orderItems) {
    const own = recipeOf.get(item.foodItemId!.toString());
    const parts = own
      ? [{ recipe: own, multiplier: item.quantity, modifiers: item.modifiers ?? [] }]
      : (item.components ?? []).flatMap((c) => {
          const recipe = c.foodItemId ? recipeOf.get(c.foodItemId.toString()) : undefined;
          return recipe ? [{ recipe, multiplier: item.quantity * c.quantity, modifiers: [] }] : [];
        });
    if (parts.length === 0) continue;
    const needed = new Map<string, number>();
    for (const { recipe, multiplier, modifiers } of parts) {
      for (const line of recipe.lines) {
        const key = line.stockItemId.toString();
        needed.set(key, (needed.get(key) ?? 0) + line.quantity * multiplier);
      }
      for (const chosen of modifiers) {
        for (const extra of recipe.modifierLines.filter(
          (m) => m.groupName === chosen.groupName && m.label === chosen.label
        )) {
          const key = extra.stockItemId.toString();
          needed.set(key, (needed.get(key) ?? 0) + extra.quantity * multiplier);
        }
      }
    }
    for (const [stockItemId, qty] of needed) {
      const stockItem = stock.get(stockItemId);
      if (!stockItem || qty <= 0) continue;
      movements.push({
        stockItemId: stockItem._id,
        type: "consumption",
        quantity: -round3(qty),
        unitCost: stockItem.avgCost,
        orderId: item.orderId,
        orderItemId: item._id,
        note: `${item.quantity} × ${item.foodName}`,
      });
    }
  }
  await repo.insertMovements(movements);
  await refreshSoldOut(restaurantId);
}

export async function getDisposableRules(ctx: RequestContext) {
  const restaurant = await new InventoryRepository(ctx.restaurantId).findRestaurant("inventorySettings");
  return { rules: restaurant?.inventorySettings?.disposableRules ?? [] };
}

export async function saveDisposableRules(ctx: RequestContext, input: DisposableRulesInput) {
  const repo = new InventoryRepository(ctx.restaurantId);
  const ids = [...new Set(input.rules.map((r) => r.stockItemId))];
  const items = await repo.findStockItems(ids);
  if (items.length !== ids.length) throw new HttpError(400, "A rule uses an item that no longer exists");
  if (items.some((i) => i.category !== "disposable")) {
    throw new HttpError(400, "Rules can only use items on the Disposables tab");
  }
  await repo.saveDisposableRules(
    input.rules.map((r) => ({
      stockItemId: new Types.ObjectId(r.stockItemId),
      orderTypes: r.orderTypes,
      per: r.per,
      quantity: r.quantity,
    }))
  );
  await writeAudit(ctx, "inventory.disposableRules", `Saved ${input.rules.length} disposable usage rule(s)`);
  return getDisposableRules(ctx);
}

/**
 * Takes disposables (plates, cups, cutlery) off the stock when a KOT round goes out, by the owner's rules: so many per
 * dish sent, or so many once per order, for the order types chosen. A dish marked Pack counts as takeaway.
 */
export async function consumeDisposables(restaurantId: string, orderId: string, itemIds: string[]) {
  const repo = new InventoryRepository(restaurantId);
  const restaurant = await repo.findRestaurant("inventorySettings");
  const rules = restaurant?.inventorySettings?.disposableRules ?? [];
  if (rules.length === 0) return;
  const [order, orderItems] = await Promise.all([repo.findOrderBrief(orderId), repo.findOrderItems(itemIds)]);
  if (!order) return;
  const sent = orderItems.filter((i) => i.status !== "cancelled");
  if (sent.length === 0) return;
  const stock = new Map((await repo.findStockItems(rules.map((r) => r.stockItemId.toString()))).map((i) => [i._id.toString(), i]));
  const postedPerOrder = await repo.disposablesPostedForOrder(orderId);

  const movements: NewMovement[] = [];
  for (const rule of rules) {
    const item = stock.get(rule.stockItemId.toString());
    if (!item || !item.isActive || rule.quantity <= 0) continue;
    const dishes = sent
      .filter((i) => rule.orderTypes.includes(i.isPacked ? "takeaway" : order.orderType))
      .reduce((sum, i) => sum + i.quantity, 0);
    if (dishes === 0) continue;
    let quantity = 0;
    if (rule.per === "dish") quantity = rule.quantity * dishes;
    else if (!postedPerOrder.has(item._id.toString())) {
      quantity = rule.quantity;
      postedPerOrder.add(item._id.toString());
    }
    if (quantity <= 0) continue;
    movements.push({
      stockItemId: item._id,
      type: "consumption",
      quantity: -round3(quantity),
      unitCost: item.avgCost,
      orderId: new Types.ObjectId(orderId),
      reason: rule.per === "order" ? "disposable-order" : "disposable",
      note: rule.per === "order" ? "Disposables for the order" : `Disposables for ${dishes} dish${dishes === 1 ? "" : "es"}`,
    });
  }
  await repo.insertMovements(movements);
  if (movements.length > 0) await refreshSoldOut(restaurantId);
}

/**
 * Some plates of an item were split off to be cancelled: the stock they used moves to the new item (a share of each
 * consumption), so cancelling it puts back or writes off just those plates.
 */
export async function splitConsumption(restaurantId: string, fromItemId: string, toItemId: string, fraction: number) {
  const repo = new InventoryRepository(restaurantId);
  const used = (await repo.movementsForOrderItems([new Types.ObjectId(fromItemId)])).filter(
    (m) => m.type === "consumption"
  );
  if (used.length === 0) return;
  const moved: NewMovement[] = [];
  for (const m of used) {
    const share = round3(m.quantity * fraction);
    if (share === 0) continue;
    moved.push({
      stockItemId: m.stockItemId,
      type: "consumption",
      quantity: share,
      unitCost: m.unitCost,
      orderId: m.orderId,
      orderItemId: new Types.ObjectId(toItemId),
      note: m.note,
    });
    await repo.addToMovement(m._id, -share);
  }
  await repo.insertMovements(moved);
}

export async function settleCancelledItems(restaurantId: string, entries: { itemId: string; cooked: boolean }[]) {
  if (entries.length === 0) return;
  const repo = new InventoryRepository(restaurantId);
  const movements = await repo.movementsForOrderItems(entries.map((e) => new Types.ObjectId(e.itemId)));
  const posted: NewMovement[] = [];
  for (const entry of entries) {
    const own = movements.filter((m) => m.orderItemId?.toString() === entry.itemId);
    if (own.some((m) => m.type === "reversal" || m.type === "wastage")) continue;
    for (const used of own.filter((m) => m.type === "consumption")) {
      const base = {
        stockItemId: used.stockItemId,
        unitCost: used.unitCost,
        orderId: used.orderId,
        orderItemId: used.orderItemId,
      };
      posted.push({ ...base, type: "reversal", quantity: -used.quantity, note: "Item cancelled" });
      if (entry.cooked)
        posted.push({ ...base, type: "wastage", quantity: used.quantity, note: "Cancelled after cooking" });
    }
  }
  await repo.insertMovements(posted);
  await refreshSoldOut(restaurantId);
}

/**
 * Puts back (or writes off) the stock of every dish of a cancelled order. `cookedItemIds` are the dishes the kitchen had
 * started before the order was cancelled; every dish of the order is marked cancelled by then, so its status no longer
 * says. Without the list (an older caller) any dish not cancelled is treated as cooked.
 */
export async function settleCancelledOrder(restaurantId: string, orderId: string, cookedItemIds?: string[]) {
  const items = await new InventoryRepository(restaurantId).findItemsOfOrder(orderId);
  const cooked = cookedItemIds ? new Set(cookedItemIds) : null;
  await settleCancelledItems(
    restaurantId,
    items.map((item) => ({
      itemId: item._id.toString(),
      cooked: cooked ? cooked.has(item._id.toString()) : item.status !== "cancelled",
    }))
  );
}
