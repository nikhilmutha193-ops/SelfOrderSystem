import { freeQtyOf } from "./complimentaryLimits";

interface BillLine {
  foodName: string;
  quantity: number;
  total: number;
  unitPrice?: number;
  isJain?: boolean;
  /** The KOT (kitchen round) the dish was sent in. */
  kotRound?: number | null;
  isPacked?: boolean;
  note?: string;
  modifiers?: { label: string; priceDelta?: number }[];
  complimentary?: boolean;
  freeQty?: number;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * One line per dish and KOT on an invoice: the same dish at the same price (and Jain mark) in the same KOT comes out as
 * "3 x Ghee Idli" even when it was split plate by plate on the kitchen screen. A dish sent in another KOT is its own line. Free plates and totals are added up.
 */
export function mergeBillLines<T extends BillLine>(items: T[]): T[] {
  const merged = new Map<string, T>();
  for (const item of items) {
    const key = [
      item.foodName.trim().toLowerCase(),
      item.unitPrice ?? "",
      item.isJain ? "jain" : "",
      // Per KOT: the same dish sent in another KOT stays on its own line.
      item.kotRound ?? "",
    ].join("|");
    const same = merged.get(key);
    const copy = typeof (item as { toObject?: () => T }).toObject === "function"
      ? (item as unknown as { toObject: () => T }).toObject()
      : { ...item };
    if (!same) {
      merged.set(key, { ...copy, freeQty: freeQtyOf(item) });
      continue;
    }
    same.quantity += item.quantity;
    same.total = round2(same.total + item.total);
    same.freeQty = (same.freeQty ?? 0) + freeQtyOf(item);
  }
  return [...merged.values()].map((line) => ({
    ...line,
    complimentary: (line.freeQty ?? 0) > 0 && (line.freeQty ?? 0) >= line.quantity,
  }));
}

/**
 * The add-on prices of one plate when customization options change its price: each chosen option with its extra
 * price (the dish's own price is not repeated). Empty when no option costs anything, so plain dishes print as before.
 */
export function priceBreakup(item: {
  unitPrice?: number;
  modifiers?: { label: string; priceDelta?: number }[];
}): { label: string; amount: number | null }[] {
  const chosen = item.modifiers ?? [];
  const extra = chosen.reduce((sum, m) => sum + (m.priceDelta ?? 0), 0);
  if (!chosen.length || extra === 0 || item.unitPrice === undefined) return [];
  return [
    ...chosen.map((m) => ({ label: m.label, amount: m.priceDelta ? round2(m.priceDelta) : null })),
  ];
}

/** The dish's own price per plate, without its priced options: this is the Price column on an invoice, and the Total includes the options. */
export function baseUnitPrice(item: { unitPrice: number; modifiers?: { priceDelta?: number }[] }): number {
  const extra = (item.modifiers ?? []).reduce((sum, m) => sum + (m.priceDelta ?? 0), 0);
  return round2(item.unitPrice - extra);
}
