import { chargedQtyOf } from "./complimentaryLimits";
import { IManualDiscount } from "../models/Order";
import { IOrderItem } from "../models/OrderItem";
import { ITaxRate } from "../models/Restaurant";

export interface InvoiceTaxLine {
  name: string;
  percent: number;
  base: number;
  amount: number;
}

export interface InvoiceTotals {
  subtotal: number;
  couponDiscount: number;
  manualDiscount: number;
  loyaltyDiscount: number;
  discount: number;
  serviceChargePercent: number;
  serviceCharge: number;
  packagingCharge: number;
  extraCharges: { name: string; amount: number }[];
  taxableAmount: number;
  taxLines: InvoiceTaxLine[];
  roundOff: number;
  /**
   * A manual correction in rupees. With `adjustmentBeforeTax` it is part of `taxableAmount` (GST is on it); without it
   * (adjustments made before 27 December 2026) it was added after tax and round off. Either way it is inside grandTotal.
   */
  adjustment: number;
  /** The name printed for it; empty means "Adjustment". */
  adjustmentLabel: string;
  adjustmentBeforeTax: boolean;
  grandTotal: number;
}

export interface PricingInput {
  couponDiscount?: number;
  manualDiscount?: Pick<IManualDiscount, "type" | "value"> | null;
  loyaltyDiscount?: number;
  serviceChargePercent?: number;
  /** Named extra charges that apply to this bill. */
  extraCharges?: { name: string; type: "fixed" | "percent"; value: number }[];
  /** When set (flat packaging mode) this replaces the per-dish packaging charges. */
  flatPackaging?: number;
  /** Staff removed packaging from this bill. */
  packagingWaived?: boolean;
  /** A manual correction (whole rupees, + or -). It never takes the taxable value or the total below zero. */
  adjustment?: number;
  adjustmentLabel?: string;
  /** Part of the taxable value (new adjustments); otherwise added after tax and round off (old ones). */
  adjustmentBeforeTax?: boolean;
}

export function manualDiscountAmount(
  discount: Pick<IManualDiscount, "type" | "value"> | null | undefined,
  base: number
): number {
  if (!discount || discount.value <= 0 || base <= 0) return 0;
  const raw = discount.type === "percent" ? (base * discount.value) / 100 : discount.value;
  return round2(Math.min(raw, base));
}

export type InvoiceItem = Pick<IOrderItem, "status" | "total"> &
  Partial<Pick<IOrderItem, "quantity" | "packagingCharge" | "complimentary" | "freeQty" | "isPacked">>;

export function packagingTotal(items: InvoiceItem[]): number {
  return round2(
    items
      .filter((i) => i.status !== "cancelled")
      .reduce((sum, i) => sum + (i.packagingCharge ?? 0) * chargedQtyOf(i), 0)
  );
}

export function computeInvoiceTotals(
  items: InvoiceItem[],
  taxRates: ITaxRate[],
  pricing: number | PricingInput = 0
): InvoiceTotals {
  const input: PricingInput = typeof pricing === "number" ? { couponDiscount: pricing } : pricing;
  const rawSubtotal = round2(items.filter((i) => i.status !== "cancelled").reduce((sum, i) => sum + i.total, 0));

  const couponDiscount = round2(Math.min(Math.max(input.couponDiscount ?? 0, 0), rawSubtotal));
  const manualDiscount = manualDiscountAmount(input.manualDiscount, round2(rawSubtotal - couponDiscount));
  const loyaltyDiscount = round2(
    Math.min(Math.max(input.loyaltyDiscount ?? 0, 0), round2(rawSubtotal - couponDiscount - manualDiscount))
  );
  const discount = round2(couponDiscount + manualDiscount + loyaltyDiscount);

  const serviceChargePercent = Math.max(input.serviceChargePercent ?? 0, 0);
  const serviceCharge = round2(((rawSubtotal - discount) * serviceChargePercent) / 100);
  const packagingCharge = input.packagingWaived
    ? 0
    : input.flatPackaging !== undefined
      ? round2(Math.max(input.flatPackaging, 0))
      : packagingTotal(items);
  const extraBase = round2(rawSubtotal - discount);
  const extraCharges = (input.extraCharges ?? [])
    .map((c) => ({
      name: c.name,
      amount: round2(c.type === "percent" ? (extraBase * Math.max(c.value, 0)) / 100 : Math.max(c.value, 0)),
    }))
    .filter((c) => c.amount > 0);
  const extraTotal = round2(extraCharges.reduce((sum, c) => sum + c.amount, 0));
  const beforeAdjustment = round2(rawSubtotal - discount + serviceCharge + packagingCharge + extraTotal);
  const beforeTax = !!input.adjustmentBeforeTax;
  // A correction before tax is part of the taxable value (never below zero), so GST is worked out on it.
  const taxAdjustment = beforeTax ? Math.max(round2(input.adjustment ?? 0), -beforeAdjustment) : 0;
  const taxableAmount = round2(beforeAdjustment + taxAdjustment);

  const { taxLines, roundOff, payable } = taxAndRound(taxableAmount, taxRates);
  // An old correction (after tax) changes what is paid by exactly its amount; tax and round off stay as worked out.
  const lateAdjustment = beforeTax ? 0 : Math.max(Math.round(input.adjustment ?? 0), -payable);
  const adjustment = beforeTax ? taxAdjustment : lateAdjustment;
  const grandTotal = payable + lateAdjustment;

  return {
    subtotal: rawSubtotal,
    couponDiscount,
    manualDiscount,
    loyaltyDiscount,
    discount,
    serviceChargePercent,
    serviceCharge,
    packagingCharge,
    extraCharges,
    taxableAmount,
    taxLines,
    roundOff,
    adjustment,
    adjustmentLabel: adjustment ? (input.adjustmentLabel ?? "").trim() : "",
    adjustmentBeforeTax: adjustment !== 0 && beforeTax,
    grandTotal,
  };
}

/** GST on a taxable value at the given rates, and the total rounded to the rupee. */
export function taxAndRound(taxableAmount: number, taxRates: Pick<ITaxRate, "name" | "percent">[]) {
  const taxLines: InvoiceTaxLine[] = taxRates.map((rate) => ({
    name: rate.name,
    percent: rate.percent,
    base: taxableAmount,
    amount: round2((taxableAmount * rate.percent) / 100),
  }));
  const exactTotal = round2(taxableAmount + taxLines.reduce((sum, t) => sum + t.amount, 0));
  const payable = Math.round(exactTotal);
  return { taxLines, roundOff: round2(payable - exactTotal), payable };
}

/** What an invoice calls the adjustment: its own name, or "Adjustment". */
export function adjustmentName(label: string | undefined | null): string {
  return label?.trim() || "Adjustment";
}

export function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
