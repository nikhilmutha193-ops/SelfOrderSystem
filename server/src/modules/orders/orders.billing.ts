import { ClientSession, HydratedDocument } from "mongoose";

import { RequestContext } from "../../core/context";
import { emit } from "../../core/events";
import { withTransaction } from "../../core/transaction";
import { IBillSnapshot, IOrder, IPayment, PaymentMethod } from "../../models/Order";
import { IOrderItem } from "../../models/OrderItem";
import { IRestaurant } from "../../models/Restaurant";
import { writeAudit } from "../../utils/audit";
import { computeDiscountAmount, findValidCoupon } from "../../utils/coupon";
import { freeQtyOf } from "../../utils/complimentaryLimits";
import { assertDayOpen } from "../../utils/dayLock";
import { paidBeforeKitchen } from "../../utils/dineInPayment";
import { HttpError } from "../../utils/httpError";
import { computeInvoiceTotals, InvoiceItem, InvoiceTotals, PricingInput, round2 } from "../../utils/invoice";
import { DEFAULT_SAC, financialYearLabel, nextInvoiceNumber } from "../../utils/invoiceNumber";
import { normalizePhone } from "../../utils/phone";
import { syncTableState } from "../../utils/tableState";
import { getOwnedOrder, requireOwner } from "./orders.access";
import { assertCreditAllowed, assertCreditCustomer } from "../credit/credit.service";
import { OrdersRepository } from "./orders.repository";
import { GenerateBillInput, SettleInput } from "./orders.schema";

type OrderDoc = HydratedDocument<IOrder>;
type PricingRestaurant = Pick<IRestaurant, "taxRates" | "billingSettings"> | null | undefined;

const CHANGED_ELSEWHERE = "This order was just updated by someone else. Refresh and try again.";

/** The extra charges that apply to an order: automatic ones for its type (unless removed) and ones staff added. */
export function extraChargesFor(
  order: Pick<IOrder, "orderType" | "extraChargeKeys" | "extraChargesOff">,
  restaurant: PricingRestaurant
) {
  const added = new Set(order.extraChargeKeys ?? []);
  const removed = new Set(order.extraChargesOff ?? []);
  return (restaurant?.billingSettings?.extraCharges ?? []).filter(
    (c) =>
      c.active &&
      (added.has(c.key) || (c.autoApply && c.orderTypes.includes(order.orderType) && !removed.has(c.key)))
  );
}

export function pricingFor(
  order: Pick<
    IOrder,
    | "orderType"
    | "discountAmount"
    | "manualDiscount"
    | "serviceChargeWaived"
    | "packagingWaived"
    | "loyaltyRedeem"
    | "extraChargeKeys"
    | "extraChargesOff"
    | "adjustment"
  >,
  restaurant: PricingRestaurant,
  items?: InvoiceItem[]
): PricingInput {
  const billing = restaurant?.billingSettings;
  // Flat packaging: one amount per order when it is takeaway/delivery or a dish was marked Pack.
  const flat =
    billing?.packagingMode === "flat" && items
      ? order.orderType !== "dine-in" || items.some((i) => i.status !== "cancelled" && i.isPacked)
        ? (billing.packagingFlatCharge ?? 0)
        : 0
      : undefined;
  return {
    packagingWaived: !!order.packagingWaived,
    extraCharges: extraChargesFor(order, restaurant).map(({ name, type, value }) => ({ name, type, value })),
    ...(flat !== undefined && { flatPackaging: flat }),
    couponDiscount: order.discountAmount,
    manualDiscount: order.manualDiscount,
    loyaltyDiscount: order.loyaltyRedeem?.amount ?? 0,
    adjustment: order.adjustment?.amount ?? 0,
    adjustmentLabel: order.adjustment?.label ?? "",
    adjustmentBeforeTax: !!order.adjustment?.beforeTax,
    serviceChargePercent: order.serviceChargeWaived ? 0 : (restaurant?.billingSettings?.serviceChargePercent ?? 0),
  };
}

export function totalsForOrder(
  order: Pick<
    IOrder,
    | "bill"
    | "orderType"
    | "discountAmount"
    | "manualDiscount"
    | "serviceChargeWaived"
    | "packagingWaived"
    | "loyaltyRedeem"
    | "extraChargeKeys"
    | "extraChargesOff"
    | "adjustment"
  >,
  items: InvoiceItem[],
  restaurant: PricingRestaurant
): InvoiceTotals {
  if (order.bill) {
    const bill = order.bill;
    return {
      subtotal: bill.subtotal,
      couponDiscount: bill.couponDiscount ?? bill.discount,
      manualDiscount: bill.manualDiscount ?? 0,
      loyaltyDiscount: bill.loyaltyDiscount ?? 0,
      discount: bill.discount,
      serviceChargePercent: bill.serviceChargePercent ?? 0,
      serviceCharge: bill.serviceCharge ?? 0,
      packagingCharge: bill.packagingCharge ?? 0,
      extraCharges: (bill.extraCharges ?? []).map(({ name, amount }) => ({ name, amount })),
      taxableAmount: bill.taxableAmount,
      taxLines: bill.taxLines.map(({ name, percent, base, amount }) => ({ name, percent, base, amount })),
      roundOff: bill.roundOff,
      adjustment: bill.adjustment ?? 0,
      adjustmentLabel: bill.adjustmentLabel ?? "",
      adjustmentBeforeTax: !!bill.adjustmentBeforeTax,
      grandTotal: bill.grandTotal,
    };
  }
  return computeInvoiceTotals(items, restaurant?.taxRates ?? [], pricingFor(order, restaurant, items));
}

export function snapshotFromTotals(
  totals: InvoiceTotals,
  restaurant: Pick<IRestaurant, "invoiceSettings">,
  couponCode: string | undefined,
  legacy: boolean
): IBillSnapshot {
  return {
    subtotal: totals.subtotal,
    couponDiscount: totals.couponDiscount,
    manualDiscount: totals.manualDiscount,
    loyaltyDiscount: totals.loyaltyDiscount,
    discount: totals.discount,
    serviceChargePercent: totals.serviceChargePercent,
    serviceCharge: totals.serviceCharge,
    packagingCharge: totals.packagingCharge,
    extraCharges: totals.extraCharges,
    couponCode,
    taxableAmount: totals.taxableAmount,
    taxLines: totals.taxLines,
    roundOff: totals.roundOff,
    adjustment: totals.adjustment,
    adjustmentLabel: totals.adjustmentLabel,
    adjustmentBeforeTax: totals.adjustmentBeforeTax,
    grandTotal: totals.grandTotal,
    sac: restaurant.invoiceSettings?.sacCode || DEFAULT_SAC,
    placeOfSupply: restaurant.invoiceSettings?.placeOfSupply ?? "",
    legacy,
  };
}

function activeSubtotal(items: Pick<IOrderItem, "status" | "total">[]): number {
  return items.filter((i) => i.status !== "cancelled").reduce((sum, i) => sum + i.total, 0);
}

export async function refreshCouponDiscount(repo: OrdersRepository, order: OrderDoc): Promise<void> {
  if (order.status !== "open" || !order.couponCode) return;
  const items = await repo.findItems(order._id);
  const subtotal = activeSubtotal(items);
  const coupon = await repo.findCoupon(order.couponCode);
  const expired = !!coupon?.expiresAt && coupon.expiresAt.getTime() < Date.now();
  if (!coupon || !coupon.isActive || expired || subtotal < coupon.minOrderValue) {
    order.couponCode = undefined;
    order.discountAmount = 0;
  } else {
    order.discountAmount = computeDiscountAmount(coupon, subtotal);
  }
  await repo.saveOrder(order);
}

async function transition(
  repo: OrdersRepository,
  order: OrderDoc,
  from: IOrder["status"],
  changes: Partial<IOrder>,
  session?: ClientSession
): Promise<void> {
  if (!(await repo.transitionOrder(order._id, from, changes, session))) {
    throw new HttpError(409, CHANGED_ELSEWHERE);
  }
}

async function syncOrderTable(order: Pick<IOrder, "orderType" | "tableId"> & Partial<Pick<IOrder, "payAtCounter">>): Promise<void> {
  // A bill left for the counter no longer belongs to the table's seating, which may be someone else's by now.
  if (order.payAtCounter) return;
  if (order.orderType === "dine-in" && order.tableId) await syncTableState(order.tableId);
}

async function billOpenOrder(ctx: RequestContext, repo: OrdersRepository, order: OrderDoc, input: GenerateBillInput) {
  if (order.status !== "open") throw new HttpError(409, "Only an open order can be billed");

  const items = await repo.findItems(order._id);
  if (!items.some((i) => i.status !== "cancelled")) {
    throw new HttpError(409, "Add at least one item before generating the bill");
  }
  const restaurant = await repo.findRestaurant();
  if (!restaurant) throw new HttpError(404, "Restaurant not found");
  // Orders paid before cooking (kiosk, cafe flow, or dine-in when guests pay first) send their items once paid.
  const sentOnPayment = paidBeforeKitchen(order, restaurant);
  const unsent = items.filter((i) => i.status === "pending" && i.kotRound == null).length;
  if (unsent > 0 && !sentOnPayment) {
    throw new HttpError(
      409,
      `Send ${unsent} item${unsent === 1 ? "" : "s"} to the kitchen or cancel ${unsent === 1 ? "it" : "them"} before billing`
    );
  }
  const subtotal = activeSubtotal(items);

  let couponDiscount = 0;
  let couponId: IOrder["_id"] | null = null;
  if (order.couponCode) {
    try {
      const coupon = await findValidCoupon(ctx.restaurantId, order.couponCode, subtotal, order.customerPhone);
      couponDiscount = computeDiscountAmount(coupon, subtotal);
      couponId = coupon._id;
    } catch (err) {
      const reason = err instanceof HttpError ? err.message.replace(/\.$/, "") : "it is no longer valid";
      throw new HttpError(409, `Coupon ${order.couponCode} can't be used: ${reason}. Remove it and try again.`);
    }
  }

  const totals = computeInvoiceTotals(items, restaurant.taxRates, {
    ...pricingFor(order, restaurant, items),
    couponDiscount,
  });
  const prefix = restaurant.invoiceSettings?.invoicePrefix || "INV";
  const financialYear = order.financialYear ?? financialYearLabel(new Date(), restaurant.timezone);
  // A reopened bill keeps its number, so billing it again updates that invoice rather than making a new one.
  const reissued = !!order.invoiceNumber;

  const changes = await withTransaction(async (session) => {
    if (couponId && !(await repo.claimCouponUse(couponId, session))) {
      throw new HttpError(409, `Coupon ${order.couponCode} has reached its usage limit. Remove it and try again.`);
    }
    if (couponId) {
      await repo.recordCouponRedemption(couponId, order._id, normalizePhone(order.customerPhone) ?? "", session);
    }
    const invoiceNumber =
      order.invoiceNumber ?? (await nextInvoiceNumber(ctx.restaurantId, prefix, financialYear, session));
    const next: Partial<IOrder> = {
      status: "billed",
      billedAt: new Date(),
      invoiceNumber,
      financialYear,
      discountAmount: couponDiscount,
      bill: snapshotFromTotals(totals, restaurant, order.couponCode, false),
      ...(input.customerGstin && { customerGstin: input.customerGstin }),
    };
    await transition(repo, order, "open", next, session);
    return next;
  });
  order.set(changes);
  await syncOrderTable(order);

  await writeAudit(
    ctx,
    "order.bill",
    reissued
      ? `Updated invoice ${order.invoiceNumber} after it was reopened: total ₹${totals.grandTotal.toFixed(2)}`
      : `Generated bill ${order.invoiceNumber} (₹${totals.grandTotal.toFixed(2)})`
  );
  await emit("order.billed", { restaurantId: ctx.restaurantId, orderId: order._id.toString() });
}

/**
 * Puts a coupon on, swaps it or takes it off a bill that was made but is not paid yet (`code` null takes it off), so the
 * till can fix the amount without reopening the bill: it keeps its invoice number and is made again in one step, which
 * only works while the bill is still unpaid. The tax rates and service charge percent saved on the bill are kept; only
 * what depends on the discount moves. The coupon use is counted for the new coupon and given back for the old one, like
 * billing and reopening do. Printing the invoice again shows the new total.
 */
export async function changeCouponOnBill(ctx: RequestContext, order: OrderDoc, code: string | null) {
  // A guest can't change a bill the staff have already made.
  if (ctx.auth.role !== "admin") throw new HttpError(403, "Ask the staff to change the coupon on this bill.");
  const saved = order.toObject().bill;
  if (order.status !== "billed" || !saved) throw new HttpError(409, "A coupon can only be changed on an open order or an unpaid bill");
  await assertDayOpen(ctx, order.billedAt, "change the coupon on");

  const repo = new OrdersRepository(ctx.restaurantId);
  const restaurant = await repo.findRestaurant();
  if (!restaurant) throw new HttpError(404, "Restaurant not found");
  const items = await repo.findItems(order._id);
  const wanted = code ? code.trim().toUpperCase() : null;
  const current = order.couponCode ?? null;
  if (wanted === current) return { order, totals: totalsForOrder(order, items, restaurant) };

  let couponId: IOrder["_id"] | null = null;
  let couponDiscount = 0;
  if (wanted) {
    const subtotal = activeSubtotal(items);
    const coupon = await findValidCoupon(ctx.restaurantId, wanted, subtotal, order.customerPhone);
    couponDiscount = computeDiscountAmount(coupon, subtotal);
    couponId = coupon._id;
  }

  const totals = computeInvoiceTotals(
    items,
    // The rates and service charge the bill was made with, not today's settings.
    saved.taxLines.map(({ name, percent }) => ({ name, percent })),
    { ...pricingFor(order, restaurant, items), couponDiscount, serviceChargePercent: saved.serviceChargePercent ?? 0 }
  );
  const bill = {
    ...snapshotFromTotals(totals, restaurant, wanted ?? undefined, false),
    sac: saved.sac,
    placeOfSupply: saved.placeOfSupply,
  };
  const changes: Partial<IOrder> = { discountAmount: couponDiscount, bill, ...(wanted && { couponCode: wanted }) };

  await withTransaction(async (session) => {
    if (current) {
      await repo.releaseCouponUse(current, session);
      await repo.releaseCouponRedemption(order._id, session);
    }
    if (couponId) {
      if (!(await repo.claimCouponUse(couponId, session))) {
        throw new HttpError(409, `Coupon ${wanted} has reached its usage limit.`);
      }
      await repo.recordCouponRedemption(couponId, order._id, normalizePhone(order.customerPhone) ?? "", session);
    }
    if (!(await repo.transitionOrder(order._id, "billed", changes, session, wanted ? [] : ["couponCode"]))) {
      throw new HttpError(409, CHANGED_ELSEWHERE);
    }
  });
  order.set(changes);
  if (!wanted) order.couponCode = undefined;

  const was = saved.grandTotal;
  await writeAudit(
    ctx,
    "order.coupon",
    wanted
      ? `${current ? `Changed coupon ${current} to` : "Applied coupon"} ${wanted} on bill ${order.invoiceNumber}: total ₹${was.toFixed(2)} to ₹${totals.grandTotal.toFixed(2)}`
      : `Removed coupon ${current} from bill ${order.invoiceNumber}: total ₹${was.toFixed(2)} to ₹${totals.grandTotal.toFixed(2)}`
  );
  return { order, totals };
}

export interface BillCorrection {
  /** The cancelled dish: the line itself, or the new cancelled line that carries the cancelled plates. */
  cancelled: HydratedDocument<IOrderItem>;
  /** Only some plates of the line were cancelled. */
  split: boolean;
  /** The amount to pay before and after the correction. */
  was: number;
  now: number;
  /** A coupon that no longer applies (the bill fell below its minimum order) and was taken off. */
  couponRemoved: string | null;
}

/**
 * Cancels a dish (or some plates of it) on a bill that is made but not paid, whatever the kitchen did with it (a served
 * dish too), and makes the invoice again in the same step: it keeps its number, the dish is cancelled and the saved
 * `bill` is rewritten in one transaction, so nobody has to reopen the bill first. The tax rates, service charge percent,
 * SAC and place of supply saved on the bill are kept; the coupon, manual discount, loyalty points and adjustment are
 * worked out again on what is left (a coupon whose minimum order is no longer reached is taken off and its use given
 * back). Stock follows the usual `order.itemCancelled` event, which the caller emits.
 */
export async function cancelDishOnBill(
  ctx: RequestContext,
  order: OrderDoc,
  item: HydratedDocument<IOrderItem>,
  input: { quantity?: number; reason?: string; note?: string }
): Promise<BillCorrection> {
  const saved = order.toObject().bill;
  if (order.status !== "billed" || !saved) throw new HttpError(409, "This order is no longer open");
  await assertDayOpen(ctx, order.billedAt, "cancel dishes on");

  const repo = new OrdersRepository(ctx.restaurantId);
  const restaurant = await repo.findRestaurant();
  if (!restaurant) throw new HttpError(404, "Restaurant not found");

  const split = input.quantity !== undefined && input.quantity < item.quantity;
  if (!split) {
    const others = (await repo.findItems(order._id)).filter(
      (i) => i.status !== "cancelled" && !i._id.equals(item._id)
    );
    if (others.length === 0) {
      throw new HttpError(
        409,
        "This is the only dish on the bill. Cancel the whole bill instead, or reopen it and add the right dish first."
      );
    }
  }

  let correction!: BillCorrection;
  await withTransaction(async (session) => {
    const cancelled = split
      ? await repo.splitCancelledPlates(item, input.quantity!, freeQtyOf(item), input.reason, input.note, session)
      : await repo.cancelItem(item._id.toString(), input.reason, input.note, session);
    if (!cancelled) throw new HttpError(404, "Order item not found");

    const items = await repo.findItems(order._id, { session });
    const subtotal = activeSubtotal(items);
    let couponDiscount = 0;
    let couponRemoved: string | null = null;
    if (order.couponCode) {
      const coupon = await repo.findCoupon(order.couponCode);
      if (!coupon || subtotal < coupon.minOrderValue) {
        // The bill no longer qualifies: the coupon comes off and its use is given back.
        couponRemoved = order.couponCode;
        await repo.releaseCouponUse(order.couponCode, session);
        await repo.releaseCouponRedemption(order._id, session);
      } else {
        couponDiscount = computeDiscountAmount(coupon, subtotal);
      }
    }

    const totals = computeInvoiceTotals(
      items,
      // The rates and service charge the bill was made with, not today's settings.
      saved.taxLines.map(({ name, percent }) => ({ name, percent })),
      { ...pricingFor(order, restaurant, items), couponDiscount, serviceChargePercent: saved.serviceChargePercent ?? 0 }
    );
    const bill = {
      ...snapshotFromTotals(totals, restaurant, couponRemoved ? undefined : order.couponCode, false),
      sac: saved.sac,
      placeOfSupply: saved.placeOfSupply,
    };
    const changes: Partial<IOrder> = { discountAmount: couponDiscount, bill };
    if (!(await repo.transitionOrder(order._id, "billed", changes, session, couponRemoved ? ["couponCode"] : []))) {
      throw new HttpError(409, CHANGED_ELSEWHERE);
    }
    order.set(changes);
    if (couponRemoved) order.couponCode = undefined;
    correction = { cancelled, split, was: saved.grandTotal, now: totals.grandTotal, couponRemoved };
  });
  return correction;
}

export async function generateBill(ctx: RequestContext, orderId: string, input: GenerateBillInput) {
  const order = await getOwnedOrder(ctx, orderId);
  await billOpenOrder(ctx, new OrdersRepository(ctx.restaurantId), order, input);
  return order;
}

export async function reopenBill(ctx: RequestContext, orderId: string, reason: string) {
  const order = await getOwnedOrder(ctx, orderId);
  if (order.status !== "billed") throw new HttpError(409, "Only a billed, unpaid order can be reopened");
  await assertDayOpen(ctx, order.billedAt, "reopen");

  const repo = new OrdersRepository(ctx.restaurantId);
  const was = order.bill?.grandTotal;
  const changes: Partial<IOrder> = { status: "open", bill: null, billedAt: null };
  await withTransaction(async (session) => {
    await transition(repo, order, "billed", changes, session);
    if (order.couponCode) {
      await repo.releaseCouponUse(order.couponCode, session);
      await repo.releaseCouponRedemption(order._id, session);
    }
  });
  order.set(changes);
  await syncOrderTable(order);

  await writeAudit(
    ctx,
    "order.reopen",
    `Reopened bill ${order.invoiceNumber}${was !== undefined ? ` (was ₹${was.toFixed(2)})` : ""}: ${reason}`
  );
  return order;
}

function buildPayments(
  ctx: RequestContext,
  order: Pick<IOrder, "_id" | "customerPhone">,
  input: SettleInput,
  total: number
): IPayment[] {
  const lines: (Partial<Pick<IPayment, "payerPhone" | "proofKey" | "reference" | "tendered">> & {
    method: IPayment["method"];
    amount: number;
  })[] = input.payments ?? (input.paymentMethod
    ? [{ method: input.paymentMethod, amount: total, payerPhone: input.payerPhone, proofKey: input.proofKey }]
    : []);
  if (lines.length === 0) throw new HttpError(400, "Add at least one payment");

  // Only a bill of nothing (every dish complimentary) is settled with a payment of zero.
  if (total > 0 && lines.some((line) => line.amount <= 0)) {
    throw new HttpError(400, "Payment amounts must be more than zero");
  }

  const sum = round2(lines.reduce((acc, line) => acc + line.amount, 0));
  if (Math.abs(sum - total) > 0.001) {
    throw new HttpError(400, `Payments add up to ₹${sum.toFixed(2)} but the bill is ₹${total.toFixed(2)}`);
  }

  const orderId = order._id.toString();
  // The number the guest already gave for this order stands in when none is typed for the UPI payment.
  const guestPhone = normalizePhone(order.customerPhone);
  const now = new Date();
  return lines.map((line) => {
    if (line.method === "cash" && line.tendered !== undefined && line.tendered < line.amount) {
      throw new HttpError(400, "Cash received is less than the cash amount");
    }
    let payerPhone: string | undefined;
    if (line.method === "upi") {
      if (line.payerPhone) {
        const normalized = normalizePhone(line.payerPhone);
        if (!normalized) throw new HttpError(400, "Enter a valid mobile number for the UPI payment");
        payerPhone = normalized;
      }
      if (line.proofKey && !line.proofKey.startsWith(`${orderId}-`)) {
        throw new HttpError(400, "That payment screenshot belongs to another order");
      }
      if (!payerPhone && !line.proofKey && guestPhone) payerPhone = guestPhone;
    }
    return {
      method: line.method,
      amount: round2(line.amount),
      ...(line.reference && { reference: line.reference }),
      ...(payerPhone && { payerPhone }),
      ...(line.method === "upi" && line.proofKey && { proofKey: line.proofKey }),
      ...(line.method === "cash" &&
        line.tendered !== undefined && { tendered: line.tendered, change: round2(line.tendered - line.amount) }),
      receivedBy: ctx.auth.id,
      receivedByName: ctx.admin?.username,
      at: now,
    };
  });
}

function summarizeMethod(payments: IPayment[]): PaymentMethod {
  const methods = new Set(payments.map((p) => p.method));
  return methods.size === 1 ? payments[0].method : "split";
}

/** Settles a bill. A UPI payment may carry the payer's mobile number or a screenshot, but neither is required. */
export async function settleOrder(ctx: RequestContext, orderId: string, input: SettleInput) {
  const order = await getOwnedOrder(ctx, orderId);
  const repo = new OrdersRepository(ctx.restaurantId);
  const wantsCredit = input.paymentMethod === "credit" || (input.payments ?? []).some((p) => p.method === "credit");
  if (wantsCredit) assertCreditCustomer(order);
  if (order.status === "open") await billOpenOrder(ctx, repo, order, {});
  if (order.status !== "billed" || !order.bill) throw new HttpError(409, "This order is not open");

  const payments = buildPayments(ctx, order, input, order.bill.grandTotal);
  const onAccount = payments.filter((p) => p.method === "credit").reduce((sum, p) => sum + p.amount, 0);
  if (onAccount > 0) await assertCreditAllowed(ctx.restaurantId, order, onAccount);
  const changes: Partial<IOrder> = {
    status: "closed",
    payments,
    paymentMethod: summarizeMethod(payments),
    checkoutTime: new Date(),
  };
  await transition(repo, order, "billed", changes);
  order.set(changes);
  // Dishes already waiting at the pass are handed over with the payment.
  await repo.serveReadyItems(order._id);
  await syncOrderTable(order);

  const breakdown = payments.map((p) => `${p.method} ₹${p.amount.toFixed(2)}`).join(" + ");
  await writeAudit(
    ctx,
    "order.pay",
    `Settled bill ${order.invoiceNumber} for ${order.customerName || "guest"} (${breakdown})`
  );
  await emit("order.settled", { restaurantId: ctx.restaurantId, orderId: order._id.toString() });
  return order;
}

export async function cancelOrder(ctx: RequestContext, orderId: string, reason: string | undefined) {
  const order = await getOwnedOrder(ctx, orderId);
  if (order.status === "closed") throw new HttpError(409, "This bill is already paid. Void it instead.");
  if (order.status === "cancelled") throw new HttpError(409, "This order is already cancelled");
  if (order.status === "billed" && !reason) throw new HttpError(400, "A reason is required to cancel a bill");
  if (order.status === "billed") await assertDayOpen(ctx, order.billedAt, "cancel");

  const repo = new OrdersRepository(ctx.restaurantId);
  const from = order.status;
  const changes: Partial<IOrder> = {
    status: "cancelled",
    cancelledAt: new Date(),
    ...(reason && { cancelReason: reason }),
  };
  await withTransaction(async (session) => {
    await transition(repo, order, from, changes, session);
    if (from === "billed" && order.couponCode) {
      await repo.releaseCouponUse(order.couponCode, session);
      await repo.releaseCouponRedemption(order._id, session);
    }
  });
  order.set(changes);
  // Every dish goes with the order, however far the kitchen got; the stock handler is told which ones were cooked.
  const { cookedIds } = await repo.cancelAllItems(order._id);
  await syncOrderTable(order);

  const label = from === "billed" ? `bill ${order.invoiceNumber}` : `order for ${order.customerName || "guest"}`;
  await writeAudit(ctx, "order.cancel", `Cancelled ${label}${reason ? `: ${reason}` : ""}`);
  await emit("order.cancelled", {
    restaurantId: ctx.restaurantId,
    orderId: order._id.toString(),
    voided: false,
    cookedItemIds: cookedIds,
  });
  return order;
}

export async function voidBill(ctx: RequestContext, orderId: string, reason: string) {
  await requireOwner(ctx, "void a paid bill");
  const order = await getOwnedOrder(ctx, orderId);
  if (order.status !== "closed") throw new HttpError(409, "Only a paid bill can be voided");

  const repo = new OrdersRepository(ctx.restaurantId);
  const changes: Partial<IOrder> = { status: "cancelled", voidedAt: new Date(), voidReason: reason };
  await withTransaction(async (session) => {
    await transition(repo, order, "closed", changes, session);
    if (order.couponCode) {
      await repo.releaseCouponUse(order.couponCode, session);
      await repo.releaseCouponRedemption(order._id, session);
    }
  });
  order.set(changes);
  // The sale is gone, so its dishes are marked cancelled too. The food was served and eaten, so stock is left alone
  // (the stock handler ignores a void).
  await repo.cancelAllItems(order._id);

  await writeAudit(ctx, "order.void", `Voided bill ${order.invoiceNumber}: ${reason}`);
  await emit("order.cancelled", { restaurantId: ctx.restaurantId, orderId: order._id.toString(), voided: true });
  return order;
}
