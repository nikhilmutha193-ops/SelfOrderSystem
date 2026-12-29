import { RequestContext } from "../../core/context";
import { withTransaction } from "../../core/transaction";
import { writeAudit } from "../../utils/audit";
import { assertDayOpen } from "../../utils/dayLock";
import { assertComplimentaryWithinLimits, complimentaryLimits, freeQtyOf } from "../../utils/complimentaryLimits";
import { HttpError } from "../../utils/httpError";
import { IBillSnapshot } from "../../models/Order";
import { computeInvoiceTotals, manualDiscountAmount, round2, taxAndRound } from "../../utils/invoice";
import { detachUnpaidOrders, syncTableState } from "../../utils/tableState";
import { getOwnedOrder } from "./orders.access";
import { extraChargesFor, pricingFor, refreshCouponDiscount } from "./orders.billing";
import { packagingFor } from "../pricing/pricing";
import { OrdersRepository } from "./orders.repository";
import { AdjustmentInput, ManualDiscountInput, SplitInput } from "./orders.schema";

/**
 * A guest finishes at the table and will pay at the counter: their bill stays open for the POS and Admin to settle,
 * and the table is released for the next guests. Staff already know from the checkout message the guest sends.
 */
export async function requestCounterPayment(ctx: RequestContext, orderId: string) {
  const order = await getOwnedOrder(ctx, orderId);
  if (ctx.auth.role !== "table") throw new HttpError(403, "Only the guest can ask to pay at the counter");
  if (order.status !== "open" && order.status !== "billed") throw new HttpError(409, "This order is no longer waiting for payment");
  const repo = new OrdersRepository(ctx.restaurantId);
  if (!(await repo.findItems(order._id)).some((i) => i.status !== "cancelled")) {
    throw new HttpError(409, "There is nothing on this order to pay for");
  }
  if (order.orderType !== "dine-in" || !order.tableId) return { released: false };

  const table = order.tableId;
  await detachUnpaidOrders(table);
  // Other guests' unpaid orders on the same table session are left to them; the table is freed only when none are left.
  const status = await syncTableState(table, { endSession: true });
  await writeAudit(ctx, "order.payAtCounter", `Guest ${order.customerName || "Guest"} will pay at the counter`);
  return { released: status === "available" };
}

function requireOpen(status: string, action: string) {
  if (status !== "open") throw new HttpError(409, `Only an open order can be ${action}. Reopen the bill first.`);
}

function label(order: { customerName: string; invoiceNumber?: string }) {
  return order.invoiceNumber ?? order.customerName;
}

export async function splitOrder(ctx: RequestContext, orderId: string, input: SplitInput) {
  const order = await getOwnedOrder(ctx, orderId);
  requireOpen(order.status, "split");

  const repo = new OrdersRepository(ctx.restaurantId);
  const active = (await repo.findItems(order._id)).filter((i) => i.status !== "cancelled");
  const wanted = new Set(input.itemIds);
  const moving = active.filter((i) => wanted.has(i._id.toString()));
  if (moving.length !== wanted.size) throw new HttpError(400, "Some of those items aren't on this order");
  if (moving.length === active.length) throw new HttpError(400, "Leave at least one item on the original bill");

  const created = await repo.createOrder({
    orderType: order.orderType,
    tableId: order.tableId,
    deliveryProvider: order.deliveryProvider,
    source: order.source,
    customerName: order.customerName,
    customerPhone: order.customerPhone,
    members: 1,
    status: "open",
    splitFrom: order._id,
    estimatedReadyAt: order.estimatedReadyAt,
  });
  await repo.moveItems(
    moving.map((i) => i._id),
    created._id
  );
  await refreshCouponDiscount(repo, order);

  await writeAudit(ctx, "order.split", `Moved ${moving.length} item(s) from ${label(order)} to a new bill`);
  return { order, created };
}

export async function mergeOrders(ctx: RequestContext, orderId: string, intoOrderId: string) {
  if (orderId === intoOrderId) throw new HttpError(400, "Choose a different order to merge into");
  const source = await getOwnedOrder(ctx, orderId);
  const repo = new OrdersRepository(ctx.restaurantId);
  const target = await repo.findOrder(intoOrderId);
  if (!target) throw new HttpError(404, "The order to merge into was not found");
  requireOpen(source.status, "merged");
  requireOpen(target.status, "merged into");

  await repo.moveAllItems(source._id, target._id);
  source.set({
    status: "cancelled",
    cancelReason: `Merged into ${label(target)}`,
    mergedInto: target._id,
    couponCode: undefined,
    discountAmount: 0,
    manualDiscount: null,
    adjustment: null,
  });
  await repo.saveOrder(source);

  if (source.estimatedReadyAt && (!target.estimatedReadyAt || source.estimatedReadyAt > target.estimatedReadyAt)) {
    target.estimatedReadyAt = source.estimatedReadyAt;
    await repo.saveOrder(target);
  }
  await refreshCouponDiscount(repo, target);
  if (source.tableId) await syncTableState(source.tableId);

  await writeAudit(ctx, "order.merge", `Merged ${label(source)} into ${label(target)}`);
  return target;
}

export async function transferOrder(ctx: RequestContext, orderId: string, tableId: string) {
  const order = await getOwnedOrder(ctx, orderId);
  if (order.orderType !== "dine-in") throw new HttpError(400, "Only dine-in orders can move tables");
  if (order.status !== "open" && order.status !== "billed") {
    throw new HttpError(409, "Only an unpaid order can move tables");
  }

  const repo = new OrdersRepository(ctx.restaurantId);
  const table = await repo.findTable(tableId);
  if (!table) throw new HttpError(404, "Table not found");
  if (order.tableId?.equals(table._id)) throw new HttpError(400, "The order is already at this table");
  if (!table.isGuest && table.status !== "available") throw new HttpError(409, `Table ${table.code} is not free`);

  const previousTableId = order.tableId;
  order.set({ tableId: table._id, sessionId: undefined });
  await repo.saveOrder(order);
  await syncTableState(table._id);
  if (previousTableId) await syncTableState(previousTableId);

  await writeAudit(ctx, "order.transfer", `Moved ${label(order)} to table ${table.code}`);
  return order;
}

export async function setManualDiscount(ctx: RequestContext, orderId: string, input: ManualDiscountInput) {
  const order = await getOwnedOrder(ctx, orderId);
  requireOpen(order.status, "discounted");
  if (input.type === "percent" && input.value > 100)
    throw new HttpError(400, "A percentage discount can't exceed 100%");

  const repo = new OrdersRepository(ctx.restaurantId);
  const items = await repo.findItems(order._id);
  const base = round2(
    items.filter((i) => i.status !== "cancelled").reduce((sum, i) => sum + i.total, 0) - order.discountAmount
  );
  if (base <= 0) throw new HttpError(409, "Add items before giving a discount");
  const percent = input.type === "percent" ? input.value : (input.value / base) * 100;

  const admin = ctx.admin ?? (await repo.findAdmin(ctx.auth.id));
  const restaurant = await repo.findRestaurant("billingSettings");
  const limit = restaurant?.billingSettings?.maxStaffDiscountPercent ?? 10;
  if (!admin?.isOwner && percent > limit + 0.0001) {
    throw new HttpError(403, `Your discount limit is ${limit}%. Ask the owner to give a bigger discount.`);
  }

  order.manualDiscount = { type: input.type, value: input.value, reason: input.reason, by: ctx.auth.id };
  await repo.saveOrder(order);
  const shown = input.type === "percent" ? `${input.value}%` : `₹${input.value.toFixed(2)}`;
  await writeAudit(ctx, "order.discount", `Gave ${shown} off ${label(order)}: ${input.reason}`);
  return order;
}

export async function removeManualDiscount(ctx: RequestContext, orderId: string) {
  const order = await getOwnedOrder(ctx, orderId);
  requireOpen(order.status, "changed");
  order.manualDiscount = null;
  await new OrdersRepository(ctx.restaurantId).saveOrder(order);
  await writeAudit(ctx, "order.discount", `Removed the manual discount on ${label(order)}`);
  return order;
}

/**
 * A manual correction on an unpaid order: add rupees or take them off, under a name printed on the invoice
 * ("Corkage", "Breakage"), with an optional note for the audit log. It is part of the taxable value, after discounts and
 * charges and before GST, so the GST is worked out on it and the amount to pay moves by the adjustment plus its GST.
 * Taking off counts against the staff discount limit, together with the manual discount already given, so it can't be
 * used to go round it.
 *
 * It works on an open order and on a billed one that is not paid yet, so it can be done at the till right before
 * settling without reopening the bill: the invoice keeps its number and its saved totals are worked out again with
 * the tax rates the bill was made with.
 */
export async function setAdjustment(ctx: RequestContext, orderId: string, input: AdjustmentInput) {
  const order = await getOwnedOrder(ctx, orderId);
  return applyAdjustment(ctx, order, { amount: input.amount, label: input.label, reason: input.reason });
}

export async function removeAdjustment(ctx: RequestContext, orderId: string) {
  const order = await getOwnedOrder(ctx, orderId);
  if (!order.adjustment) return order;
  return applyAdjustment(ctx, order, null);
}

/** A saved bill without its adjustment: the taxable value before it and the total to pay without it. */
function billWithoutAdjustment(bill: IBillSnapshot) {
  const adjustment = bill.adjustment ?? 0;
  if (!adjustment) return { taxable: bill.taxableAmount, payable: bill.grandTotal };
  if (!bill.adjustmentBeforeTax) return { taxable: bill.taxableAmount, payable: bill.grandTotal - adjustment };
  const taxable = round2(bill.taxableAmount - adjustment);
  return { taxable, payable: taxAndRound(taxable, bill.taxLines).payable };
}

/** The saved bill with a new adjustment (or none) before tax, at the tax rates it was made with. */
function billWithAdjustment(bill: IBillSnapshot, next: { amount: number; label: string } | null): IBillSnapshot {
  const { taxable: base } = billWithoutAdjustment(bill);
  const amount = next ? Math.max(next.amount, -base) : 0;
  const taxableAmount = round2(base + amount);
  const { taxLines, roundOff, payable } = taxAndRound(taxableAmount, bill.taxLines);
  return {
    ...bill,
    taxableAmount,
    taxLines,
    roundOff,
    adjustment: amount,
    adjustmentLabel: amount ? (next?.label ?? "") : "",
    adjustmentBeforeTax: amount !== 0,
    grandTotal: payable,
  };
}

async function applyAdjustment(
  ctx: RequestContext,
  order: Awaited<ReturnType<typeof getOwnedOrder>>,
  next: { amount: number; label: string; reason: string } | null
) {
  if (order.status !== "open" && order.status !== "billed") {
    throw new HttpError(409, "Only an unpaid order can be adjusted.");
  }
  const repo = new OrdersRepository(ctx.restaurantId);
  const billed = order.status === "billed" ? order.toObject().bill : null;
  if (order.status === "billed" && !billed) throw new HttpError(409, "This bill can't be adjusted.");
  if (billed) await assertDayOpen(ctx, order.billedAt, "adjust");

  // The taxable value without any adjustment, and what the staff discount limit is measured against.
  let base: number;
  let discountBase: number;
  let given: number;
  const restaurant = await repo.findRestaurant();
  if (billed) {
    base = billWithoutAdjustment(billed).taxable;
    discountBase = round2(billed.subtotal - (billed.couponDiscount ?? 0));
    given = billed.manualDiscount ?? 0;
  } else {
    const items = (await repo.findItems(order._id)).filter((i) => i.status !== "cancelled");
    if (next && items.length === 0) throw new HttpError(409, "Add items before adjusting the bill");
    base = computeInvoiceTotals(items, restaurant?.taxRates ?? [], {
      ...pricingFor(order, restaurant, items),
      adjustment: 0,
    }).taxableAmount;
    discountBase = round2(items.reduce((sum, i) => sum + i.total, 0) - order.discountAmount);
    given = manualDiscountAmount(order.manualDiscount, discountBase);
  }

  if (next && next.amount < 0) {
    if (-next.amount > base) {
      throw new HttpError(400, `You can't take off more than the bill before GST: ₹${base.toFixed(2)}`);
    }
    const admin = ctx.admin ?? (await repo.findAdmin(ctx.auth.id));
    const limit = restaurant?.billingSettings?.maxStaffDiscountPercent ?? 10;
    const percent = discountBase > 0 ? ((given - next.amount) / discountBase) * 100 : 100;
    if (!admin?.isOwner && percent > limit + 0.0001) {
      throw new HttpError(
        403,
        `Your discount limit is ${limit}% of the bill, counting any discount already given. Ask the owner to take off more.`
      );
    }
  }

  const was = order.adjustment;
  const adjustment = next ? { ...next, beforeTax: true, by: ctx.auth.id, at: new Date() } : null;
  let total: number | null = null;
  if (billed) {
    // The saved bill carries the totals, so they are worked out again, in one step that only works while unpaid.
    const bill = billWithAdjustment(billed, next);
    if (!(await repo.transitionOrder(order._id, "billed", { adjustment, bill }))) {
      throw new HttpError(409, "This order was just updated by someone else. Refresh and try again.");
    }
    order.set({ adjustment, bill });
    total = bill.grandTotal;
  } else {
    order.adjustment = adjustment;
    await repo.saveOrder(order);
  }

  const money = (n: number) => `${n > 0 ? "+" : "-"}₹${Math.abs(n)}`;
  const totalText = total == null ? "" : ` (total now ₹${total.toFixed(2)})`;
  await writeAudit(
    ctx,
    "order.adjustment",
    next
      ? `${next.amount > 0 ? "Added" : "Took off"} ₹${Math.abs(next.amount)} as "${next.label}" before GST on ${label(order)}${totalText}${next.reason ? `: ${next.reason}` : ""}`
      : `Removed the ${was ? `${money(was.amount)} ` : ""}${was?.label ? `"${was.label}" ` : ""}adjustment on ${label(order)}${totalText}`
  );
  return order;
}

export async function setServiceCharge(ctx: RequestContext, orderId: string, waived: boolean) {
  const order = await getOwnedOrder(ctx, orderId);
  requireOpen(order.status, "changed");
  order.serviceChargeWaived = waived;
  await new OrdersRepository(ctx.restaurantId).saveOrder(order);
  await writeAudit(ctx, "order.serviceCharge", `${waived ? "Removed" : "Restored"} service charge on ${label(order)}`);
  return order;
}

/** Takes the packaging charge off an open order (or puts it back). */
export async function setPackagingWaived(ctx: RequestContext, orderId: string, waived: boolean) {
  const order = await getOwnedOrder(ctx, orderId);
  requireOpen(order.status, "changed");
  order.packagingWaived = waived;
  await new OrdersRepository(ctx.restaurantId).saveOrder(order);
  await writeAudit(ctx, "order.packaging", `${waived ? "Removed" : "Restored"} packaging charge on ${label(order)}`);
  return order;
}

/** Adds or removes one of the restaurant's extra charges (delivery, cutlery...) on an open order. */
export async function setExtraCharge(ctx: RequestContext, orderId: string, key: string, applied: boolean) {
  const order = await getOwnedOrder(ctx, orderId);
  requireOpen(order.status, "changed");
  const repo = new OrdersRepository(ctx.restaurantId);
  const restaurant = await repo.findRestaurant();
  const charge = restaurant?.billingSettings?.extraCharges?.find((c) => c.key === key && c.active);
  if (!charge) throw new HttpError(404, "That charge isn't available");

  const automatic = charge.autoApply && charge.orderTypes.includes(order.orderType);
  const without = (list?: string[]) => (list ?? []).filter((k) => k !== key);
  if (automatic) {
    order.extraChargesOff = applied ? without(order.extraChargesOff) : [...without(order.extraChargesOff), key];
  } else {
    order.extraChargeKeys = applied ? [...without(order.extraChargeKeys), key] : without(order.extraChargeKeys);
  }
  await repo.saveOrder(order);
  await writeAudit(ctx, "order.extraCharge", `${applied ? "Added" : "Removed"} ${charge.name} on ${label(order)}`);
  return { order, applied: extraChargesFor(order, restaurant).some((c) => c.key === key) };
}

/** Marks a line to be packed (or not) on an open order: it then carries the dish's packaging charge. */
export async function setItemPacked(ctx: RequestContext, itemId: string, packed: boolean) {
  const repo = new OrdersRepository(ctx.restaurantId);
  const item = await repo.findItem(itemId);
  if (!item || item.status === "cancelled") throw new HttpError(404, "Order item not found");
  const order = await repo.findOrder(item.orderId.toString());
  if (!order) throw new HttpError(404, "Order not found");
  requireOpen(order.status, "changed");

  // A takeaway or delivery order always carries the charge; on dine-in it follows the mark.
  const [food] = item.foodItemId ? await repo.findActiveFoodItems([item.foodItemId.toString()]) : [];
  const charge = packed || order.orderType !== "dine-in" ? packagingFor(food ?? {}, "takeaway") : 0;
  const updated = await repo.setItemPacked(item._id, packed, charge);
  await refreshCouponDiscount(repo, order);
  await writeAudit(
    ctx,
    "orderItem.packed",
    `${packed ? "Marked" : "Unmarked"} "${item.foodName}" x${item.quantity} to be packed`
  );
  return updated;
}

export async function markComplimentary(ctx: RequestContext, itemId: string, reason: string, quantity = 1) {
  const repo = new OrdersRepository(ctx.restaurantId);
  const item = await repo.findItem(itemId);
  if (!item || item.status === "cancelled") throw new HttpError(404, "Order item not found");
  if (item.complimentary || freeQtyOf(item) >= item.quantity) {
    throw new HttpError(409, "This item is already complimentary");
  }
  const order = await repo.findOrder(item.orderId.toString());
  if (!order) throw new HttpError(404, "Order not found");
  requireOpen(order.status, "changed");

  // Plates are made free on the same line (its quantity stays; only the rest is charged), within the limits per dish
  // and per order.
  const have = freeQtyOf(item);
  const add = Math.min(quantity, item.quantity - have);
  const free = new Map<string, number>();
  for (const i of await repo.findItems(order._id)) {
    if (i.status !== "cancelled" && i.foodItemId && freeQtyOf(i) > 0) {
      free.set(i.foodItemId.toString(), (free.get(i.foodItemId.toString()) ?? 0) + freeQtyOf(i));
    }
  }
  const limits = complimentaryLimits((await repo.findRestaurant("billingSettings"))?.billingSettings);
  assertComplimentaryWithinLimits(
    limits,
    free,
    [{ dishId: item.foodItemId?.toString() ?? item._id.toString(), name: item.foodName, quantity: add }],
    409
  );

  const updated = await repo.setItemFreeQty(item, have + add, reason);
  await refreshCouponDiscount(repo, order);
  await writeAudit(
    ctx,
    "orderItem.complimentary",
    `Made ${add} "${item.foodName}" complimentary (₹${(item.unitPrice * add).toFixed(2)}): ${reason}`
  );
  return updated;
}
