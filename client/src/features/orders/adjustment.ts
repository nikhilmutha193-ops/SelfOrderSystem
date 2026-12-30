import type { InvoiceTotals } from "../../lib/types";

/** Names offered with one tap in the adjust dialog. */
export const ADJUSTMENT_NAMES = ["No change", "Corkage", "Cake cutting", "Breakage", "Extra service", "Special discount", "Delivery"];

/** The quick name for settling a bill on a round amount when there is no change; it asks for the amount to pay. */
export const NO_CHANGE = "No change";

/** What an invoice calls the adjustment: its own name, or "Adjustment". */
export const adjustmentName = (label: string | null | undefined) => label?.trim() || "Adjustment";

/** "+₹100.00" / "-₹20.00". */
export const adjustmentAmount = (amount: number) => `${amount > 0 ? "+" : "-"}₹${Math.abs(amount).toFixed(2)}`;

/** Whether the totals carry an adjustment shown before the GST lines (new) or after the round off (older ones). */
export function adjustmentPlace(totals: Pick<InvoiceTotals, "adjustment" | "adjustmentBeforeTax">): "before" | "after" | null {
  if (!totals.adjustment) return null;
  return totals.adjustmentBeforeTax ? "before" : "after";
}

/**
 * The amount to pay with an adjustment before GST, worked out like the server: the taxable value moves by it (never
 * below zero), each tax line is on the new value, rounded to the rupee.
 */
export function totalWithAdjustment(
  totals: Pick<InvoiceTotals, "taxableAmount" | "taxLines" | "adjustment" | "adjustmentBeforeTax" | "grandTotal">,
  amount: number
) {
  const r2 = (n: number) => Math.round(n * 100) / 100;
  const current = totals.adjustment ?? 0;
  // The taxable value without the adjustment the bill already has (an older one sat outside it).
  const base = r2(totals.taxableAmount - (totals.adjustmentBeforeTax ? current : 0));
  const taxable = r2(base + Math.max(amount, -base));
  const tax = totals.taxLines.reduce((sum, t) => sum + r2((taxable * t.percent) / 100), 0);
  return { base, taxable, total: Math.round(r2(taxable + tax)) };
}

/**
 * The whole-rupee adjustment before GST that makes the amount to pay `target` (for "No change": a ₹506 bill settled
 * for ₹500). GST and the rupee rounding move the total in steps of a little over a rupee, so now and then a total is
 * skipped (₹641 goes straight to ₹639): then `exact` is false and `below` / `above` are the nearest totals that can be
 * reached, for the cashier to pick. `amount` is 0 when the bill already comes to `target`.
 */
export function adjustmentForTotal(
  totals: Pick<InvoiceTotals, "taxableAmount" | "taxLines" | "adjustment" | "adjustmentBeforeTax" | "grandTotal">,
  target: number
): { amount: number; total: number; exact: boolean; below: number | null; above: number | null } {
  const start = totalWithAdjustment(totals, 0);
  if (!Number.isFinite(target) || target < 0) return { amount: 0, total: start.total, exact: false, below: null, above: null };
  if (start.total === target) return { amount: 0, total: target, exact: true, below: null, above: null };
  const step = target < start.total ? -1 : 1;
  const limit = step < 0 ? Math.floor(start.base) : 100000;
  let previous = start.total;
  for (let n = 1; n <= limit; n++) {
    const total = totalWithAdjustment(totals, step * n).total;
    if (total === target) return { amount: step * n, total, exact: true, below: null, above: null };
    if ((step < 0 && total < target) || (step > 0 && total > target)) {
      // Jumped over it: the totals on either side are the nearest ones.
      const [below, above] = step < 0 ? [total, previous] : [previous, total];
      return { amount: 0, total: start.total, exact: false, below, above };
    }
    previous = total;
  }
  // Not reachable at all (more off than the bill before GST): the lowest it can go.
  return { amount: 0, total: start.total, exact: false, below: step < 0 ? previous : null, above: step > 0 ? previous : null };
}
