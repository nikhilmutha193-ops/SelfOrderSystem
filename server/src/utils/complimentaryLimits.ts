import { HttpError } from "./httpError";

/** How many plates of an order line are free: all of them on a fully free line, else the `freeQty` set on it. */
export function freeQtyOf(item: { quantity?: number; complimentary?: boolean; freeQty?: number }): number {
  const quantity = item.quantity ?? 0;
  return item.complimentary ? quantity : Math.min(quantity, Math.max(0, item.freeQty ?? 0));
}

/** The mark after a dish name on invoices: "(Complimentary)", or "(2 Complimentary)" when only some plates are free. */
export function freeLabel(item: { quantity?: number; complimentary?: boolean; freeQty?: number }): string {
  const free = freeQtyOf(item);
  if (free <= 0) return "";
  return free >= (item.quantity ?? 0) ? " (Complimentary)" : ` (${free} Complimentary)`;
}

/** The plates of a line that are charged for. */
export function chargedQtyOf(item: { quantity?: number; complimentary?: boolean; freeQty?: number }): number {
  return Math.max(0, (item.quantity ?? 0) - freeQtyOf(item));
}

/** How many plates staff may give free: of one dish in an order, and of all dishes together (0 = no limit). */
export interface ComplimentaryLimits {
  perItem: number;
  perOrder: number;
}

export function complimentaryLimits(
  billing: { complimentaryPerItemMax?: number; complimentaryPerOrderMax?: number } | undefined
): ComplimentaryLimits {
  const perItem = Math.round(Number(billing?.complimentaryPerItemMax ?? 1));
  const perOrder = Math.round(Number(billing?.complimentaryPerOrderMax ?? 0));
  return {
    perItem: Number.isFinite(perItem) ? Math.min(50, Math.max(1, perItem)) : 1,
    perOrder: Number.isFinite(perOrder) ? Math.min(200, Math.max(0, perOrder)) : 0,
  };
}

const plates = (n: number) => (n === 1 ? "one plate" : `${n} plates`);

/**
 * Checks free plates against the limits. `already` is what the order has free now (by dish); `adding` is what is being
 * made free. Throws with `status` (400 when adding a new line, 409 when changing a saved one).
 */
export function assertComplimentaryWithinLimits(
  limits: ComplimentaryLimits,
  already: Map<string, number>,
  adding: { dishId: string; name: string; quantity: number }[],
  status: 400 | 409
) {
  const free = new Map(already);
  let all = [...already.values()].reduce((sum, n) => sum + n, 0);
  for (const line of adding) {
    const dish = (free.get(line.dishId) ?? 0) + line.quantity;
    if (dish > limits.perItem) {
      throw new HttpError(status, `Only ${plates(limits.perItem)} of ${line.name} can be complimentary in an order`);
    }
    all += line.quantity;
    if (limits.perOrder > 0 && all > limits.perOrder) {
      throw new HttpError(status, `An order can have at most ${plates(limits.perOrder)} complimentary in all`);
    }
    free.set(line.dishId, dish);
  }
}
