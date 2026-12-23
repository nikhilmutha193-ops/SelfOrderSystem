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
  status?: string;
  cancelReason?: string;
  /** Plates already given back by refunds (a line refunded in full is cancelled with the reason "refunded"). */
  refundedQty?: number;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * The reason saved on every dish when its whole order is cancelled (or its paid bill is voided). The dishes are all
 * marked cancelled so nothing of the order counts any more, but the invoice that was made for it keeps listing them.
 */
export const ORDER_CANCELLED_REASON = "order-cancelled";

/**
 * The dishes that were on the bill. A dish refunded in full is cancelled with the reason "refunded" so the kitchen and
 * stock let go of it, but it was billed and its price is still in the invoice total, so it stays on the invoice (marked
 * with `refundLabel`). The dishes of an order that was cancelled or voided after its invoice was made stay too, since
 * the invoice (which keeps its number) still shows what it was for. Dishes cancelled for any other reason were never
 * charged and stay off.
 */
export function billedItems<T extends { status?: string; cancelReason?: string }>(items: T[]): T[] {
  return items.filter(
    (i) => i.status !== "cancelled" || i.cancelReason === "refunded" || i.cancelReason === ORDER_CANCELLED_REASON
  );
}

/** How many plates of a line have been refunded: all of them once the line was refunded in full. */
export function refundedUnitsOf(item: {
  quantity?: number;
  status?: string;
  cancelReason?: string;
  refundedQty?: number;
}): number {
  const quantity = item.quantity ?? 0;
  if (item.status === "cancelled" && item.cancelReason === "refunded") return quantity;
  return Math.min(quantity, Math.max(0, item.refundedQty ?? 0));
}

/** The mark after a dish name on invoices: "(Refunded)", or "(1 Refunded)" when only some plates were given back. */
export function refundLabel(item: { quantity?: number; refundedQty?: number }): string {
  const refunded = item.refundedQty ?? 0;
  if (refunded <= 0) return "";
  return refunded >= (item.quantity ?? 0) ? " (Refunded)" : ` (${refunded} Refunded)`;
}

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
      merged.set(key, { ...copy, freeQty: freeQtyOf(item), refundedQty: refundedUnitsOf(item) });
      continue;
    }
    same.quantity += item.quantity;
    same.total = round2(same.total + item.total);
    same.freeQty = (same.freeQty ?? 0) + freeQtyOf(item);
    same.refundedQty = (same.refundedQty ?? 0) + refundedUnitsOf(item);
  }
  return [...merged.values()].map((line) => ({
    ...line,
    complimentary: (line.freeQty ?? 0) > 0 && (line.freeQty ?? 0) >= line.quantity,
    refundedQty: Math.min(line.quantity, line.refundedQty ?? 0),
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
