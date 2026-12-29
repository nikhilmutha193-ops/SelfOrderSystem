import type { InvoiceTotals } from "../../lib/types";

/** Names offered with one tap in the adjust dialog. */
export const ADJUSTMENT_NAMES = ["Corkage", "Cake cutting", "Breakage", "Extra service", "Special discount", "Delivery"];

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
