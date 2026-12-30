import { resolveZone } from "../../utils/businessDay";
import { resolvePeriod, withinPeriod } from "../../utils/dateRange";
import { chargedQtyOf } from "../../utils/complimentaryLimits";
import { chooseDishCost } from "../../utils/dishCost";
import { RequestContext } from "../../core/context";
import { MenuEngineeringRepository } from "./menuEngineering.repository";

export type DishClass = "star" | "workhorse" | "puzzle" | "dog" | "unknown";

export interface DishInsight {
  foodItemId: string;
  name: string;
  category: string;
  isActive: boolean;
  quantity: number;
  revenue: number;
  avgPrice: number;
  cost: number | null;
  margin: number | null;
  marginPercent: number | null;
  totalMargin: number | null;
  mixPercent: number;
  popular: boolean;
  profitable: boolean | null;
  class: DishClass;
}

const POPULARITY_FACTOR = 0.7;

function round2(n: number) {
  return Math.round(n * 100) / 100;
}

export function classify(dishes: Omit<DishInsight, "mixPercent" | "popular" | "profitable" | "class">[]) {
  const totalQty = dishes.reduce((sum, d) => sum + d.quantity, 0);
  const popularityMix = dishes.length > 0 ? (POPULARITY_FACTOR / dishes.length) * 100 : 0;

  const costed = dishes.filter((d) => d.margin != null);
  const costedQty = costed.reduce((sum, d) => sum + d.quantity, 0);
  const avgMargin =
    costed.length === 0
      ? null
      : costedQty > 0
        ? costed.reduce((sum, d) => sum + d.margin! * d.quantity, 0) / costedQty
        : costed.reduce((sum, d) => sum + d.margin!, 0) / costed.length;

  const result: DishInsight[] = dishes.map((d) => {
    const mixPercent = totalQty > 0 ? (d.quantity / totalQty) * 100 : 0;
    const popular = totalQty > 0 && mixPercent >= popularityMix;
    const profitable = d.margin == null || avgMargin == null ? null : d.margin >= avgMargin;
    const cls: DishClass =
      profitable == null ? "unknown" : popular ? (profitable ? "star" : "workhorse") : profitable ? "puzzle" : "dog";
    return { ...d, mixPercent: round2(mixPercent), popular, profitable, class: cls };
  });

  return {
    dishes: result,
    thresholds: { popularityMixPercent: round2(popularityMix), avgMargin: avgMargin == null ? null : round2(avgMargin) },
    totalQty,
  };
}

export interface HourRange {
  fromHour: number;
  toHour: number;
}

type HourQuery = { fromHour?: number; toHour?: number };

function hourRangeOf(query: HourQuery): HourRange | null {
  if (query.fromHour == null || query.toHour == null) return null;
  if (query.fromHour === 0 && query.toHour === 24) return null;
  return { fromHour: query.fromHour, toHour: query.toHour };
}

/** Whether `hour` (0-23) is in the range; a range whose end is not after its start passes midnight. */
export function inHourRange(hour: number, range: HourRange | null): boolean {
  if (!range) return true;
  return range.toHour > range.fromHour
    ? hour >= range.fromHour && hour < range.toHour
    : hour >= range.fromHour || hour < range.toHour;
}

/** The hours of the range in the order they come in the day (22, 23, 0, 1 for 22 to 2). */
export function hoursOf(range: HourRange | null): number[] {
  const start = range?.fromHour ?? 0;
  return Array.from({ length: 24 }, (_, i) => (start + i) % 24).filter((h) => inHourRange(h, range));
}

/** The hour of the day (0-23) of a moment, on the restaurant's clock. */
export function hourIn(date: Date, timeZone: string): number {
  const text = new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", hourCycle: "h23" }).format(date);
  return Number(text) % 24;
}

/** When a dish counts as served for the hourly view: when its KOT went to the kitchen, else when it was ordered. */
function servedAtOf(item: { kotPrintedAt?: Date | null; createdAt?: Date }): Date | null {
  return item.kotPrintedAt ?? item.createdAt ?? null;
}

async function loadSales(ctx: RequestContext, query: { days?: number; from?: string; to?: string } & HourQuery) {
  const repo = new MenuEngineeringRepository(ctx.restaurantId);
  const restaurant = await repo.restaurantDay();
  const period = resolvePeriod(query, restaurant);
  const zone = resolveZone(restaurant?.timezone);
  const hours = hourRangeOf(query);
  const orders = await repo.paidOrderIdsIn(withinPeriod(period));
  const all = orders.length ? await repo.soldItems(orders.map((o) => o._id)) : [];
  const items = all
    .map((item) => {
      const at = servedAtOf(item);
      return { item, hour: at ? hourIn(at, zone) : null };
    })
    .filter((row) => !hours || (row.hour != null && inHourRange(row.hour, hours)));
  return { repo, period, zone, hours, items };
}

export async function menuEngineering(
  ctx: RequestContext,
  query: { days: number; from?: string; to?: string } & HourQuery
) {
  const { repo, period, hours, items: rows } = await loadSales(ctx, query);
  const days = period.dates.length;
  const since = period.start;
  const [foods, categories, recipes, stock] = await Promise.all([
    repo.foods(),
    repo.categories(),
    repo.recipes(),
    repo.stockItems(),
  ]);
  const items = rows.map((r) => r.item);

  const categoryName = new Map(categories.map((c) => [c._id.toString(), c.name]));
  const avgCost = new Map(stock.map((s) => [s._id.toString(), s.avgCost ?? 0]));
  const recipeOf = new Map(recipes.map((r) => [r.foodItemId.toString(), r]));

  const comboOf = new Map(foods.map((f) => [f._id.toString(), f.comboItems ?? []]));
  const costSettingOf = new Map(foods.map((f) => [f._id.toString(), { mode: f.costMode, manual: f.costPrice }]));
  // A dish's own cost: its recipe at today's average cost or the cost the owner typed, whichever the dish is set to use.
  const recipeCost = (foodId: string): number | null => {
    const recipe = recipeOf.get(foodId);
    const fromRecipe = recipe
      ? recipe.lines.reduce((sum, line) => sum + line.quantity * (avgCost.get(line.stockItemId.toString()) ?? 0), 0)
      : null;
    return chooseDishCost({ ...costSettingOf.get(foodId), recipe: fromRecipe })?.cost ?? null;
  };
  const dishCost = (foodId: string): number | null => {
    const own = recipeCost(foodId);
    if (own != null) return round2(own);
    const parts = comboOf.get(foodId) ?? [];
    if (parts.length === 0) return null;
    let total = 0;
    for (const part of parts) {
      const partCost = recipeCost(part.foodItemId.toString());
      if (partCost == null) return null;
      total += partCost * part.quantity;
    }
    return round2(total);
  };

  const sales = new Map<string, { qty: number; paidQty: number; revenue: number }>();
  for (const item of items) {
    if (!item.foodItemId) continue;
    const key = item.foodItemId.toString();
    const entry = sales.get(key) ?? { qty: 0, paidQty: 0, revenue: 0 };
    entry.qty += item.quantity;
    const paid = chargedQtyOf(item);
    if (paid > 0) {
      entry.paidQty += paid;
      entry.revenue += item.total;
    }
    sales.set(key, entry);
  }

  const dishes = foods
    .filter((food) => food.isActive || sales.has(food._id.toString()))
    .map((food) => {
      const key = food._id.toString();
      const sold = sales.get(key) ?? { qty: 0, paidQty: 0, revenue: 0 };
      const cost = dishCost(key);
      const avgPrice = sold.paidQty > 0 ? round2(sold.revenue / sold.paidQty) : food.price;
      const margin = cost == null ? null : round2(avgPrice - cost);
      return {
        foodItemId: key,
        name: food.name,
        category: categoryName.get(food.categoryId.toString()) ?? "",
        isActive: food.isActive,
        quantity: sold.qty,
        revenue: round2(sold.revenue),
        avgPrice,
        cost,
        margin,
        marginPercent: margin == null || avgPrice <= 0 ? null : round2((margin / avgPrice) * 100),
        totalMargin: margin == null ? null : round2(margin * sold.paidQty),
      };
    });

  const { dishes: classified, thresholds, totalQty } = classify(dishes);
  const counts = { star: 0, workhorse: 0, puzzle: 0, dog: 0, unknown: 0 };
  for (const d of classified) counts[d.class] += 1;

  return {
    days,
    from: period.from,
    to: period.to,
    hours,
    since: since.toISOString(),
    totals: {
      quantity: totalQty,
      revenue: round2(classified.reduce((sum, d) => sum + d.revenue, 0)),
      margin: round2(classified.reduce((sum, d) => sum + (d.totalMargin ?? 0), 0)),
      dishesWithoutRecipe: counts.unknown,
    },
    thresholds,
    counts,
    dishes: classified.sort((a, b) => b.quantity - a.quantity || a.name.localeCompare(b.name)),
  };
}

export interface HourlyDish {
  /** The dish's id, or "name:<dish name>" for a line whose dish no longer exists. */
  key: string;
  name: string;
  category: string;
  quantity: number;
  revenue: number;
  /** Plates per hour of the day ("0" to "23"), only hours that had some. */
  byHour: Record<string, number>;
  /** The hour this dish sold most plates in (the earliest one on a tie). */
  peakHour: number | null;
}

/**
 * Which dishes went out in each hour of the day over the period, with their plates. A dish counts in the hour its
 * KOT was sent (or the hour it was ordered when it never had a KOT), from paid bills only, less refunded plates.
 */
export async function dishesByHour(
  ctx: RequestContext,
  query: { days: number; from?: string; to?: string } & HourQuery
) {
  const { repo, period, zone, hours, items } = await loadSales(ctx, query);
  const [foods, categories] = await Promise.all([repo.foods(), repo.categories()]);
  const categoryName = new Map(categories.map((c) => [c._id.toString(), c.name]));
  const foodOf = new Map(foods.map((f) => [f._id.toString(), f]));

  const dishes = new Map<string, HourlyDish>();
  const hourTotals = new Map<number, { quantity: number; revenue: number; orders: Set<string> }>();

  for (const { item, hour } of items) {
    if (hour == null) continue;
    const plates = Math.max(0, item.quantity - (item.refundedQty ?? 0));
    if (plates <= 0) continue;
    const share = item.quantity > 0 ? plates / item.quantity : 0;
    const revenue = chargedQtyOf(item) > 0 ? item.total * share : 0;

    const id = item.foodItemId?.toString();
    const food = id ? foodOf.get(id) : undefined;
    const key = food ? id! : `name:${item.foodName}`;
    const dish = dishes.get(key) ?? {
      key,
      name: food?.name ?? item.foodName,
      category: food ? (categoryName.get(food.categoryId.toString()) ?? "") : "",
      quantity: 0,
      revenue: 0,
      byHour: {},
      peakHour: null,
    };
    dish.quantity += plates;
    dish.revenue += revenue;
    dish.byHour[String(hour)] = (dish.byHour[String(hour)] ?? 0) + plates;
    dishes.set(key, dish);

    const slot = hourTotals.get(hour) ?? { quantity: 0, revenue: 0, orders: new Set<string>() };
    slot.quantity += plates;
    slot.revenue += revenue;
    slot.orders.add(item.orderId.toString());
    hourTotals.set(hour, slot);
  }

  const order = hoursOf(hours);
  const rows = [...dishes.values()].map((d) => {
    let peak: number | null = null;
    for (const h of order) {
      const n = d.byHour[String(h)] ?? 0;
      if (n > 0 && (peak == null || n > d.byHour[String(peak)])) peak = h;
    }
    return { ...d, revenue: round2(d.revenue), peakHour: peak };
  });

  return {
    days: period.dates.length,
    from: period.from,
    to: period.to,
    timezone: zone,
    hours,
    /** Hours that had sales, in the order they come in the day (or in the chosen part of it). */
    activeHours: order.filter((h) => hourTotals.has(h)),
    byHour: order
      .filter((h) => hourTotals.has(h))
      .map((h) => {
        const slot = hourTotals.get(h)!;
        return { hour: h, quantity: slot.quantity, revenue: round2(slot.revenue), orders: slot.orders.size };
      }),
    totals: {
      quantity: rows.reduce((sum, d) => sum + d.quantity, 0),
      revenue: round2(rows.reduce((sum, d) => sum + d.revenue, 0)),
      dishes: rows.length,
    },
    dishes: rows.sort((a, b) => b.quantity - a.quantity || a.name.localeCompare(b.name)),
  };
}

export interface OptionDish {
  /** The dish's id, or "name:<dish name>" for a dish no longer on the menu. */
  key: string;
  name: string;
  /** Plates of this dish that had the option. */
  plates: number;
  /** Plates of this dish in the period, with or without the option. */
  dishPlates: number;
  /** plates / dishPlates, in percent. */
  sharePercent: number;
  extra: number;
}

export interface OptionInsight {
  /** "<group>|<label>", lower case: the same option on several dishes is one row. */
  key: string;
  group: string;
  label: string;
  /** Plates the option was picked on (refunded plates left out; free plates count). */
  plates: number;
  /** What the option added to the bills: its extra price on the plates that were charged. */
  extra: number;
  /** Its extra price per plate, the latest one saved on an order line. */
  priceDelta: number;
  /** Plates of the dishes it was picked with, and the share of them that took it, in percent. */
  dishPlates: number;
  sharePercent: number;
  /** Orders (bills) that had it at least once. */
  orders: number;
  dishes: OptionDish[];
}

const optionKey = (group: string, label: string) => `${group.trim().toLowerCase()}|${label.trim().toLowerCase()}`;

/**
 * The customization options guests and staff picked (Size: Large, Add-ons: Extra cheese...), from paid bills of the
 * period and part of the day, with the same counting as the dishes: refunded plates are left out, free plates count
 * as picked but add nothing. The extra is the price saved on each order line, never today's price. Options still on an
 * active dish that nobody picked in the period are listed apart, so they can be dropped or promoted.
 */
export async function customizationOptions(
  ctx: RequestContext,
  query: { days: number; from?: string; to?: string } & HourQuery
) {
  const { repo, period, hours, items } = await loadSales(ctx, query);
  const foods = await repo.foods();
  const foodOf = new Map(foods.map((f) => [f._id.toString(), f]));

  const dishPlates = new Map<string, { name: string; plates: number }>();
  const options = new Map<
    string,
    Omit<OptionInsight, "dishes" | "orders" | "dishPlates" | "sharePercent"> & {
      orders: Set<string>;
      dishes: Map<string, { name: string; plates: number; extra: number }>;
    }
  >();
  let platesWithOptions = 0;
  let totalPlates = 0;

  for (const { item } of items) {
    const plates = Math.max(0, item.quantity - (item.refundedQty ?? 0));
    if (plates <= 0) continue;
    const id = item.foodItemId?.toString();
    const food = id ? foodOf.get(id) : undefined;
    const dishKey = food ? id! : `name:${item.foodName}`;
    const dish = dishPlates.get(dishKey) ?? { name: food?.name ?? item.foodName, plates: 0 };
    dish.plates += plates;
    dishPlates.set(dishKey, dish);
    totalPlates += plates;

    const chosen = (item.modifiers ?? []).filter((m) => (m.label ?? "").trim());
    if (!chosen.length) continue;
    platesWithOptions += plates;
    // The charged plates that were kept (a refund takes its share of the free and paid plates alike).
    const paidPlates = item.quantity > 0 ? chargedQtyOf(item) * (plates / item.quantity) : 0;
    for (const m of chosen) {
      const key = optionKey(m.groupName ?? "", m.label);
      const row = options.get(key) ?? {
        key,
        group: (m.groupName ?? "").trim(),
        label: m.label.trim(),
        plates: 0,
        extra: 0,
        priceDelta: 0,
        orders: new Set<string>(),
        dishes: new Map(),
      };
      const extra = (m.priceDelta ?? 0) * paidPlates;
      row.plates += plates;
      row.extra += extra;
      row.priceDelta = m.priceDelta ?? 0;
      row.orders.add(item.orderId.toString());
      const per = row.dishes.get(dishKey) ?? { name: dish.name, plates: 0, extra: 0 };
      per.plates += plates;
      per.extra += extra;
      row.dishes.set(dishKey, per);
      options.set(key, row);
    }
  }

  const rows: OptionInsight[] = [...options.values()].map((o) => {
    const dishes = [...o.dishes.entries()]
      .map(([key, d]) => {
        const all = dishPlates.get(key)?.plates ?? d.plates;
        return {
          key,
          name: d.name,
          plates: d.plates,
          dishPlates: all,
          sharePercent: all > 0 ? round2((d.plates / all) * 100) : 0,
          extra: round2(d.extra),
        };
      })
      .sort((a, b) => b.plates - a.plates || a.name.localeCompare(b.name));
    const ofDishes = dishes.reduce((sum, d) => sum + d.dishPlates, 0);
    return {
      key: o.key,
      group: o.group,
      label: o.label,
      plates: o.plates,
      extra: round2(o.extra),
      priceDelta: o.priceDelta,
      dishPlates: ofDishes,
      sharePercent: ofDishes > 0 ? round2((o.plates / ofDishes) * 100) : 0,
      orders: o.orders.size,
      dishes,
    };
  });

  // Options on today's active dishes that were never picked in the period.
  const neverPicked: { key: string; group: string; label: string; priceDelta: number; dishes: string[] }[] = [];
  const unpicked = new Map<string, (typeof neverPicked)[number]>();
  for (const food of foods) {
    if (!food.isActive) continue;
    for (const group of food.modifierGroups ?? []) {
      for (const option of group.options ?? []) {
        if (!(option.label ?? "").trim()) continue;
        const key = optionKey(group.name ?? "", option.label);
        if (options.has(key)) continue;
        const row = unpicked.get(key) ?? {
          key,
          group: (group.name ?? "").trim(),
          label: option.label.trim(),
          priceDelta: option.priceDelta ?? 0,
          dishes: [],
        };
        if (!row.dishes.includes(food.name)) row.dishes.push(food.name);
        unpicked.set(key, row);
      }
    }
  }
  neverPicked.push(...[...unpicked.values()].sort((a, b) => a.group.localeCompare(b.group) || a.label.localeCompare(b.label)));

  return {
    days: period.dates.length,
    from: period.from,
    to: period.to,
    hours,
    totals: {
      options: rows.length,
      plates: rows.reduce((sum, o) => sum + o.plates, 0),
      extra: round2(rows.reduce((sum, o) => sum + o.extra, 0)),
      /** Plates (of every dish) that had at least one option, and all plates of the period. */
      platesWithOptions,
      totalPlates,
    },
    options: rows.sort((a, b) => b.plates - a.plates || a.label.localeCompare(b.label)),
    neverPicked,
  };
}
