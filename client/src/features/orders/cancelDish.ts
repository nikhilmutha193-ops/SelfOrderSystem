import type { InvoiceChange } from "../../lib/types";

export interface CancelDishDone {
  name: string;
  /** Set when the order was billed: the invoice was made again with the dish off it. */
  invoice: InvoiceChange | null;
}

/** The "Dish cancelled. Invoice INV/... updated: ₹294.00 to ₹231.00" line the screens show after a cancel. */
export function cancelDishMessage({ invoice }: CancelDishDone): string {
  if (!invoice) return "Dish cancelled";
  const coupon = invoice.couponRemoved ? ` Coupon ${invoice.couponRemoved} was taken off (the bill fell below its minimum).` : "";
  return `Dish cancelled. Invoice${invoice.number ? ` ${invoice.number}` : ""} updated: ₹${invoice.was.toFixed(2)} to ₹${invoice.now.toFixed(2)}.${coupon}`;
}
