import type { StockItem, StockUnit } from "../../lib/types";

/** What an item can be counted in: the word in the list, the short form next to numbers, how it is usually bought,
 * and what to say about it in the guide (the dialog and the sample file). `words` are what the import file may say. */
export const STOCK_UNIT_OPTIONS: {
  value: StockUnit;
  label: string;
  short: string;
  group: "Weight" | "Volume" | "Count";
  purchaseUnit: string;
  purchaseFactor: number;
  means: string;
  example: string;
  words: string;
}[] = [
  { value: "g", label: "grams (g)", short: "g", group: "Weight", purchaseUnit: "kg", purchaseFactor: 1000, means: "Small weights: spices, flour, sugar", example: "Turmeric powder, 500 g", words: "g, gm, gram, grams" },
  { value: "kg", label: "kilograms (kg)", short: "kg", group: "Weight", purchaseUnit: "", purchaseFactor: 1, means: "Bigger weights: rice, vegetables, meat", example: "Basmati rice, 25 kg", words: "kg, kilo, kilogram, kilograms" },
  { value: "ml", label: "millilitres (ml)", short: "ml", group: "Volume", purchaseUnit: "L", purchaseFactor: 1000, means: "Small volumes: sauces, syrups, milk", example: "Chocolate syrup, 2000 ml", words: "ml, millilitre, millilitres" },
  { value: "l", label: "litres (L)", short: "L", group: "Volume", purchaseUnit: "", purchaseFactor: 1, means: "Bigger volumes: oil, milk, water", example: "Refined oil, 15 L", words: "l, ltr, litre, litres, liter" },
  { value: "pcs", label: "pieces", short: "pcs", group: "Count", purchaseUnit: "", purchaseFactor: 1, means: "Single things counted one by one", example: "Paper cups, 500 pcs", words: "pcs, pc, piece, pieces, nos" },
  { value: "dozen", label: "dozens", short: "dozen", group: "Count", purchaseUnit: "", purchaseFactor: 1, means: "Things bought in twelves: eggs, bananas", example: "Eggs, 10 dozen", words: "dozen, dozens, doz, dz" },
  { value: "packet", label: "packets", short: "pkt", group: "Count", purchaseUnit: "", purchaseFactor: 1, means: "Sealed packets or packs", example: "Cheese slices, 6 packets", words: "packet, packets, pkt, pack" },
  { value: "box", label: "boxes", short: "box", group: "Count", purchaseUnit: "", purchaseFactor: 1, means: "Boxes or cartons", example: "Straws, 4 boxes", words: "box, boxes" },
  { value: "bottle", label: "bottles", short: "btl", group: "Count", purchaseUnit: "", purchaseFactor: 1, means: "Bottles", example: "Soda, 24 bottles", words: "bottle, bottles, btl" },
  { value: "can", label: "cans / tins", short: "can", group: "Count", purchaseUnit: "", purchaseFactor: 1, means: "Cans and tins", example: "Tomato puree, 12 cans", words: "can, cans, tin, tins" },
  { value: "tray", label: "trays", short: "tray", group: "Count", purchaseUnit: "", purchaseFactor: 1, means: "Trays: bakery, eggs", example: "Bun trays, 10 trays", words: "tray, trays" },
  { value: "bunch", label: "bunches", short: "bunch", group: "Count", purchaseUnit: "", purchaseFactor: 1, means: "Leaves and herbs sold in bunches", example: "Coriander, 8 bunches", words: "bunch, bunches" },
];

/**
 * The units a quantity can be typed in for an item counted in `unit`, each with how many of the item's own unit one of
 * it is: an item counted in ml can be typed in L (1 L = 1000 ml), one counted in kg in g, one counted in dozens in
 * pieces. The first entry is always the item's own unit. Units with no family (packets, bottles ...) only have that one.
 */
export function entryUnits(unit: StockUnit): { value: StockUnit; short: string; factor: number }[] {
  const own = { value: unit, short: unitShort(unit), factor: 1 };
  const other = (value: StockUnit, factor: number) => ({ value, short: unitShort(value), factor });
  switch (unit) {
    case "g":
      return [own, other("kg", 1000)];
    case "kg":
      return [own, other("g", 0.001)];
    case "ml":
      return [own, other("l", 1000)];
    case "l":
      return [own, other("ml", 0.001)];
    case "pcs":
      return [own, other("dozen", 12)];
    case "dozen":
      return [own, other("pcs", 1 / 12)];
    default:
      return [own];
  }
}

/** The short form of a unit, for next to a number. */
export function unitShort(unit: StockUnit | string): string {
  return STOCK_UNIT_OPTIONS.find((u) => u.value === unit)?.short ?? String(unit);
}

/**
 * Whether every word typed in the Inventory search box appears in at least one of the texts (any case, any order), so
 * "rice basmati" finds "Basmati rice" and an empty box matches everything.
 */
export function matchesSearch(search: string, ...texts: (string | null | undefined)[]) {
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const haystack = texts.filter(Boolean).join(" ").toLowerCase();
  return words.every((word) => haystack.includes(word));
}

export function qty(n: number, unit: StockUnit) {
  return `${Number(n.toFixed(3)).toLocaleString()} ${unitShort(unit)}`;
}

/**
 * What a purchase is counted in: the purchase unit only when it really holds more than one counting unit (a box of
 * 50 pcs). With one per purchase unit the item is bought by the piece, kg, litre ... so its own unit is the word.
 */
export function purchaseWord(item: Pick<StockItem, "purchaseUnit" | "purchaseFactor" | "unit">) {
  return item.purchaseUnit && item.purchaseFactor > 1 ? item.purchaseUnit : unitShort(item.unit);
}

export function inPurchaseUnits(n: number, item: Pick<StockItem, "purchaseFactor" | "purchaseUnit">) {
  if (!item.purchaseUnit || item.purchaseFactor <= 1) return null;
  return `${Number((n / item.purchaseFactor).toFixed(2)).toLocaleString()} ${item.purchaseUnit}`;
}

export function rupees(n: number) {
  return `₹${n.toFixed(2)}`;
}

export function isoDate(date: Date) {
  const pad = (v: number) => String(v).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function daysAgo(days: number) {
  return isoDate(new Date(Date.now() - days * 24 * 60 * 60 * 1000));
}

export const MOVEMENT_LABEL = {
  opening: "Opening stock",
  purchase: "Purchase",
  consumption: "Used in orders",
  reversal: "Returned (cancelled)",
  wastage: "Wastage",
  adjustment: "Adjustment",
  disposal: "Disposal",
  transfer: "Moved between stores",
} as const;

export const STORE_LABEL = { kitchen: "Kitchen", godown: "Godown" } as const;

export const DISPOSAL_REASON_LABEL = {
  expired: "Expired",
  spoiled: "Spoiled",
  damaged: "Damaged",
  spilled: "Spilled or dropped",
  returned: "Returned to the vendor",
  other: "Other",
} as const;
