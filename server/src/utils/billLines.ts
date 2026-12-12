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
  modifiers?: { label: string }[];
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
