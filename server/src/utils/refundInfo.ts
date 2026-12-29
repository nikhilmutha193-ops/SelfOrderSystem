import { round2 } from "./invoice";

/**
 * What an invoice says about refunds: the paid bill keeps its number and totals (it is the record of the sale), and the
 * refunds given back since are shown under it, with what was kept.
 */
export interface RefundInfo {
  /** Money given back so far. */
  refunded: number;
  /** What was paid in cash, UPI, card... (pay-later is not money received). */
  paid: number;
  /** Paid less refunded. */
  net: number;
  /** `full` once everything paid has gone back. */
  state: "full" | "partial";
}

export function refundInfoOf(order: {
  status?: string;
  voidedAt?: Date | null;
  refundedTotal?: number;
  payments?: { method: string; amount: number }[];
}): RefundInfo | null {
  const refunded = round2(order.refundedTotal ?? 0);
  if (order.status !== "closed" || order.voidedAt || refunded <= 0) return null;
  const paid = round2((order.payments ?? []).filter((p) => p.method !== "credit").reduce((sum, p) => sum + p.amount, 0));
  return { refunded, paid, net: round2(Math.max(0, paid - refunded)), state: refunded >= paid - 0.01 ? "full" : "partial" };
}

/** The words added to an invoice's title: "Tax Invoice - REFUNDED" (like "- CANCELLED" for a cancelled one). */
export function refundTitleSuffix(info: RefundInfo | null): string {
  if (!info) return "";
  return info.state === "full" ? " - REFUNDED" : " - PARTLY REFUNDED";
}
