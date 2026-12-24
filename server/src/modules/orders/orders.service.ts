import { FilterQuery, Types } from "mongoose";

import { RequestContext } from "../../core/context";
import { emit } from "../../core/events";
import { IOrder } from "../../models/Order";
import { writeAudit } from "../../utils/audit";
import { assertDayOpen } from "../../utils/dayLock";
import { getBusinessDayRangeForDate, getBusinessDayStart } from "../../utils/businessDay";
import { computeDiscountAmount, findValidCoupon } from "../../utils/coupon";
import { paysUpfront, restaurantPaysUpfront } from "../../utils/dineInPayment";
import { withTransaction } from "../../core/transaction";
import { HttpError } from "../../utils/httpError";
import { assertComplimentaryWithinLimits, complimentaryLimits, freeQtyOf } from "../../utils/complimentaryLimits";
import { computeInvoiceTotals } from "../../utils/invoice";
import { signToken } from "../../utils/jwt";
import { normalizePhone } from "../../utils/phone";
import { getOwnedOrder, requireOwner } from "./orders.access";
import { cancelDishOnBill, changeCouponOnBill, extraChargesFor, refreshCouponDiscount, totalsForOrder } from "./orders.billing";
import { OrdersRepository } from "./orders.repository";
import {
  AddItemsInput,
  CancelItemInput,
  OrderFilterInput,
  StartCounterInput,
  StartDeliveryInput,
  StartDineInInput,
  StartTakeawayInput,
  UpdateOrderCustomerInput,
} from "./orders.schema";
import { billQrForPrint, qrValidTill } from "../payments/billQr";
import { onlinePaymentAvailable, paytmQrAvailable } from "../payments/gateway";
import { basePriceFor, packagingFor } from "../pricing/pricing";

export interface KitchenSummary {
  active: number;
  served: number;
  ready: number;
  preparing: number;
  pendingSent: number;
  pendingUnsent: number;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

async function announceCreated<T extends { _id: Types.ObjectId }>(
  ctx: RequestContext,
  order: T,
  extra: { customerBirthday?: string } = {}
): Promise<T> {
  await emit("order.created", { restaurantId: ctx.restaurantId, orderId: order._id.toString(), ...extra });
  return order;
}

function emptyKitchenSummary(): KitchenSummary {
  return { active: 0, served: 0, ready: 0, preparing: 0, pendingSent: 0, pendingUnsent: 0 };
}

export { getOwnedOrder };

export async function buildOrderFilter(
  repo: OrdersRepository,
  query: OrderFilterInput,
  options: { includeArchived?: boolean } = {}
): Promise<FilterQuery<IOrder>> {
  const filter: FilterQuery<IOrder> = {};
  if (query.type) filter.orderType = query.type;
  if (query.tableId) filter.tableId = new Types.ObjectId(query.tableId);
  if (query.status === "unpaid") filter.status = { $in: ["open", "billed"] };
  else if (query.status) filter.status = query.status;
  if (!options.includeArchived) filter.archivedAt = null;

  if (query.today === "true") {
    const restaurant = await repo.findRestaurant("dayEndTime timezone");
    filter.checkinTime = { $gte: getBusinessDayStart(new Date(), restaurant?.dayEndTime, restaurant?.timezone) };
  } else if (query.from || query.to) {
    const restaurant = await repo.findRestaurant("dayEndTime timezone");
    const range: Record<string, Date> = {};
    if (query.from) {
      range.$gte = getBusinessDayRangeForDate(query.from, restaurant?.dayEndTime, restaurant?.timezone).start;
    }
    if (query.to) {
      range.$lt = getBusinessDayRangeForDate(query.to, restaurant?.dayEndTime, restaurant?.timezone).end;
    }
    filter.checkinTime = range;
  }
  return filter;
}

/** A table guest may only order if the admin allows it for the way they signed in (QR or code). */
async function assertGuestMayOrder(ctx: RequestContext) {
  if (ctx.auth.role !== "table") return;
  // A guest who signed in by token number is following a paid order, not ordering.
  if (ctx.auth.via === "token") {
    throw new HttpError(403, "To order more, please order at the counter.");
  }
  const restaurant = await new OrdersRepository(ctx.restaurantId).findRestaurant("tableLoginSettings");
  const access = ctx.auth.via === "code" ? restaurant?.tableLoginSettings?.manual : restaurant?.tableLoginSettings?.qr;
  if (access && access.placeOrder === false) {
    throw new HttpError(403, "Ordering from this device is turned off. Please ask the staff to place your order.");
  }
}

export async function startDineInOrder(ctx: RequestContext, input: StartDineInInput) {
  if (!ctx.auth.tableId) throw new HttpError(400, "No table session found");
  await assertGuestMayOrder(ctx);

  const repo = new OrdersRepository(ctx.restaurantId);
  const table = await repo.findTable(ctx.auth.tableId);
  if (!table) throw new HttpError(404, "Table not found");

  const sessionToken = (orderId: string) =>
    signToken({
      role: "table",
      restaurantId: ctx.restaurantId,
      id: ctx.auth.id,
      tableId: table._id.toString(),
      orderId,
      sessionId: ctx.auth.sessionId,
      via: ctx.auth.via,
    });

  if (ctx.auth.sessionId && !table.isGuest) {
    const existing = await repo.findSessionOrder(table._id, ctx.auth.sessionId);
    if (existing) return { token: sessionToken(existing._id.toString()), order: existing };
  }

  const order = await repo.createOrder({
    orderType: "dine-in",
    tableId: table._id,
    sessionId: ctx.auth.sessionId,
    customerName: input.customerName,
    customerPhone: input.customerPhone,
    customerBirthday: input.customerBirthday,
    customerMarketingConsent: input.customerMarketingConsent,
    members: input.members,
    status: "open",
  });

  await announceCreated(ctx, order, { customerBirthday: input.customerBirthday });
  return { token: sessionToken(order._id.toString()), order };
}

/**
 * Lets a guest who skipped their phone/birthday on the sign-in form fill it in later from the
 * menu page - or staff fix/complete it from the order page (e.g. New Order) - fill it in. Re-
 * announces the order so customers.handlers.ts can link it to a Customer record (and set the
 * birthday) now that there's something to link with - linkOrder() is a no-op if the order was
 * already linked.
 */
export async function updateOrderCustomer(ctx: RequestContext, orderId: string, input: UpdateOrderCustomerInput) {
  const order = await getOwnedOrder(ctx, orderId);
  // Staff can also fill in the guest on a bill that is made but not paid (a coupon needs the guest's mobile number),
  // which the invoice shows when it is printed again; a guest can't change a bill the staff made.
  const billedByStaff = order.status === "billed" && ctx.auth.role === "admin";
  if (order.status !== "open" && !billedByStaff) throw new HttpError(409, "This order is no longer open");
  if (billedByStaff) await assertDayOpen(ctx, order.billedAt, "change the guest details on");

  if (input.customerName !== undefined) order.customerName = input.customerName;
  if (input.customerPhone !== undefined) order.customerPhone = input.customerPhone;
  if (input.customerBirthday !== undefined) order.customerBirthday = input.customerBirthday;
  // Only ever "true" here (see the schema) - this can opt a guest in, never un-consent them.
  if (input.customerMarketingConsent !== undefined) order.customerMarketingConsent = input.customerMarketingConsent;
  await new OrdersRepository(ctx.restaurantId).saveOrder(order);

  if (ctx.auth.role === "admin") {
    await writeAudit(ctx, "order.updateCustomer", `Updated guest details for ${order.customerName || "Guest"}`);
  }

  await emit("order.customerUpdated", {
    restaurantId: ctx.restaurantId,
    orderId: order._id.toString(),
    // Falls back to what's already on the order (e.g. a birthday given without a phone at
    // sign-in) so adding just a phone here still carries it over to the new Customer record.
    customerBirthday: input.customerBirthday ?? order.customerBirthday,
  });
  return order;
}

export async function startDeliveryOrder(ctx: RequestContext, input: StartDeliveryInput) {
  const order = await new OrdersRepository(ctx.restaurantId).createOrder({
    orderType: "delivery",
    deliveryProvider: input.provider,
    source: "counter",
    customerName: input.customerName,
    customerPhone: input.customerPhone,
    customerBirthday: input.customerBirthday,
    members: input.members,
    status: "open",
  });
  return announceCreated(ctx, order, { customerBirthday: input.customerBirthday });
}

export async function startTakeawayOrder(ctx: RequestContext, input: StartTakeawayInput) {
  const order = await new OrdersRepository(ctx.restaurantId).createOrder({
    orderType: "takeaway",
    source: "counter",
    customerName: input.customerName,
    customerPhone: input.customerPhone,
    customerBirthday: input.customerBirthday,
    members: input.members,
    status: "open",
  });
  return announceCreated(ctx, order, { customerBirthday: input.customerBirthday });
}

export async function startCounterOrder(ctx: RequestContext, input: StartCounterInput) {
  const repo = new OrdersRepository(ctx.restaurantId);

  const table = input.tableId ? await repo.findTable(input.tableId) : null;
  if (input.tableId && !table) throw new HttpError(404, "Table not found");
  const seated = !!table && !table.isGuest && table.status !== "available";
  // Guests who pay when ordering stay seated after paying; their next round is a new order.
  const nextRound =
    table !== null &&
    seated &&
    !input.allowOccupied &&
    (await restaurantPaysUpfront(ctx.restaurantId)) &&
    !(await repo.hasUnpaidOrders(table._id));
  if (seated && !input.allowOccupied && !nextRound) {
    throw new HttpError(409, "This table is already occupied");
  }

  const order = await repo.createOrder({
    orderType: "dine-in",
    ...(table && { tableId: table._id }),
    source: "counter",
    customerName: input.customerName,
    customerPhone: input.customerPhone,
    customerBirthday: input.customerBirthday,
    members: input.members,
    status: "open",
  });

  if (table && !table.isGuest && !nextRound) await repo.occupyTable(table._id);

  return announceCreated(ctx, order, { customerBirthday: input.customerBirthday });
}

export async function addOrderItems(ctx: RequestContext, orderId: string, input: AddItemsInput) {
  await assertGuestMayOrder(ctx);
  const order = await getOwnedOrder(ctx, orderId);
  if (order.status !== "open") throw new HttpError(409, "This order is no longer open");

  const repo = new OrdersRepository(ctx.restaurantId);
  const requestedIds = [...new Set(input.items.map((line) => line.foodItemId))];
  const foods = await repo.findActiveFoodItems(requestedIds);
  const foodById = new Map(foods.map((food) => [food._id.toString(), food]));
  const missing = input.items.find((line) => !foodById.has(line.foodItemId));
  if (missing) throw new HttpError(404, `Food item ${missing.foodItemId} is not available`);
  const notJain = input.items.find((line) => line.isJain && foodById.get(line.foodItemId)?.jainAvailable === false);
  if (notJain) throw new HttpError(400, `${foodById.get(notJain.foodItemId)!.name} can't be made Jain (no onion or garlic)`);
  const categories = await repo.findCategoryStations(foods.map((food) => food.categoryId));
  const categoryStation = new Map(categories.map((c) => [c._id.toString(), c.defaultStationId ?? null]));
  const categoryName = new Map(categories.map((c) => [c._id.toString(), c.name]));
  const asksServeTiming = new Set(categories.filter((c) => c.askServeTiming).map((c) => c._id.toString()));
  const table = order.orderType === "dine-in" && order.tableId ? await repo.findTable(order.tableId.toString()) : null;
  const priceContext = { orderType: order.orderType, areaId: table?.areaId?.toString() ?? null };
  const componentIds = foods.flatMap((food) => (food.comboItems ?? []).map((c) => c.foodItemId));
  const componentNames = new Map(
    (componentIds.length ? await repo.findFoodNames(componentIds) : []).map((f) => [f._id.toString(), f.name])
  );

  if (input.items.some((line) => line.complimentary)) {
    if (ctx.auth.role !== "admin") throw new HttpError(403, "Only staff can make a dish complimentary");
    if (input.items.some((line) => line.complimentary && line.complimentaryReason.length < 3)) {
      throw new HttpError(400, "A reason is required to make a dish complimentary");
    }
    // Free plates are limited per dish and per order (Settings > Billing); anything more is paid for.
    const free = new Map<string, number>();
    for (const item of await repo.findItems(order._id)) {
      if (item.status !== "cancelled" && item.foodItemId && freeQtyOf(item) > 0) {
        free.set(item.foodItemId.toString(), (free.get(item.foodItemId.toString()) ?? 0) + freeQtyOf(item));
      }
    }
    const limits = complimentaryLimits((await repo.findRestaurant("billingSettings"))?.billingSettings);
    assertComplimentaryWithinLimits(
      limits,
      free,
      input.items
        .filter((line) => line.complimentary)
        .map((line) => ({
          dishId: line.foodItemId,
          name: foodById.get(line.foodItemId)!.name,
          quantity: Math.min(line.quantity, line.complimentaryQty ?? line.quantity),
        })),
      400
    );
  }

  const created = [];
  for (const line of input.items) {
    const food = foodById.get(line.foodItemId)!;
    // Staff, guests and kiosks can all ask for a dish to be packed (parcel).
    const packed = !!line.isPacked;

    const chosen: { groupName: string; label: string; priceDelta: number }[] = [];
    for (const selection of line.modifiers ?? []) {
      const group = (food.modifierGroups || []).find((g) => g.name === selection.groupName);
      const option = group?.options.find((o) => o.label === selection.label);
      if (group && option) chosen.push({ groupName: group.name, label: option.label, priceDelta: option.priceDelta });
    }
    const unitPrice = round2(basePriceFor(food, priceContext) + chosen.reduce((sum, m) => sum + m.priceDelta, 0));
    const components = (food.comboItems ?? [])
      .filter((c) => componentNames.has(c.foodItemId.toString()))
      .map((c) => ({ foodItemId: c.foodItemId, name: componentNames.get(c.foodItemId.toString())!, quantity: c.quantity }));

    // A free line keeps its quantity: only the plates that are not free are charged.
    const freeQty = line.complimentary ? Math.min(line.quantity, line.complimentaryQty ?? line.quantity) : 0;
    const orderItem = await repo.createItem({
      orderId: order._id,
      foodItemId: food._id,
      foodName: food.name,
      unitPrice,
      quantity: line.quantity,
      total: round2(unitPrice * (line.quantity - freeQty)),
      complimentary: freeQty === line.quantity,
      freeQty,
      complimentaryReason: line.complimentary ? line.complimentaryReason : undefined,
      isJain: !!line.isJain,
      // Only dishes of a category that asks carry the choice (after the meal unless said otherwise); others ignore it.
      serveWhen: asksServeTiming.has(food.categoryId.toString()) ? (line.serveWhen ?? "after") : null,
      isPacked: packed,
      modifiers: chosen,
      note: line.note,
      packagingCharge: packagingFor(food, packed ? "takeaway" : order.orderType),
      components,
      status: "pending",
      kotRound: null,
      stationId: food.stationId ?? categoryStation.get(food.categoryId.toString()) ?? null,
      categoryId: food.categoryId,
      categoryName: categoryName.get(food.categoryId.toString()),
    });
    created.push(orderItem);
    if (line.complimentary) {
      await writeAudit(
        ctx,
        "orderItem.complimentary",
        `Added "${food.name}" x${line.quantity} with ${freeQty} complimentary (₹${round2(unitPrice * freeQty).toFixed(2)}): ${line.complimentaryReason}`
      );
    }
  }

  await refreshCouponDiscount(repo, order);

  await emit("order.itemsAdded", {
    restaurantId: ctx.restaurantId,
    orderId: order._id.toString(),
    itemIds: created.map((item) => item._id.toString()),
    addedByRole: ctx.auth.role,
  });
  return created;
}

export async function cancelOrderItem(ctx: RequestContext, itemId: string, input: CancelItemInput) {
  const repo = new OrdersRepository(ctx.restaurantId);
  const item = await repo.findItem(itemId);
  if (!item || item.status === "cancelled") throw new HttpError(404, "Order item not found");

  const order = await repo.findOrder(item.orderId.toString());
  if (!order) throw new HttpError(404, "Order not found");
  if (order.status === "closed") throw new HttpError(409, "This bill is already paid. Void it instead.");
  if (order.status !== "open" && order.status !== "billed") throw new HttpError(409, "This order is no longer open");
  // A bill that is made but not paid can still lose a wrong dish (a served one too): the invoice is made again at once.
  const onBill = order.status === "billed";
  if (onBill && ctx.auth.role !== "admin") throw new HttpError(403, "Ask the staff to change this bill.");
  if ((item.kotRound != null || item.servedDirect) && !input.reason) {
    throw new HttpError(
      400,
      onBill
        ? "Choose a reason to cancel a dish on a bill that is already made"
        : "Choose a reason to cancel an item that was already sent to the kitchen"
    );
  }

  // Some of the plates only: the line keeps the rest and the cancelled plates become their own cancelled item.
  const partial = input.quantity !== undefined && input.quantity < item.quantity;
  if (input.quantity !== undefined && input.quantity > item.quantity) {
    throw new HttpError(400, `This line has only ${item.quantity}`);
  }
  let cancelled;
  let correction: Awaited<ReturnType<typeof cancelDishOnBill>> | null = null;
  if (onBill) {
    correction = await cancelDishOnBill(ctx, order, item, input);
    cancelled = correction.cancelled;
  } else if (partial) {
    cancelled = await withTransaction((session) =>
      repo.splitCancelledPlates(item, input.quantity!, freeQtyOf(item), input.reason, input.note, session)
    );
  } else {
    cancelled = await repo.cancelItem(itemId, input.reason, input.note);
  }
  if (!cancelled) throw new HttpError(404, "Order item not found");
  if (partial) {
    await emit("order.itemSplit", {
      restaurantId: ctx.restaurantId,
      orderId: item.orderId.toString(),
      fromItemId: item._id.toString(),
      toItemId: cancelled._id.toString(),
      fraction: input.quantity! / item.quantity,
    });
  }
  await refreshCouponDiscount(repo, order);

  const why = input.reason ? ` (${input.reason.replace(/_/g, " ")}${input.note ? `: ${input.note}` : ""})` : "";
  const onInvoice = correction
    ? ` on bill ${order.invoiceNumber}: total ₹${correction.was.toFixed(2)} to ₹${correction.now.toFixed(2)}${
        correction.couponRemoved ? `, coupon ${correction.couponRemoved} taken off (the bill fell below its minimum)` : ""
      }`
    : "";
  await writeAudit(
    ctx,
    "orderItem.cancel",
    `Cancelled item "${cancelled.foodName}" x${cancelled.quantity}${partial ? ` of ${item.quantity}` : ""}${onInvoice}${why}`
  );
  await emit("order.itemCancelled", {
    restaurantId: ctx.restaurantId,
    orderId: cancelled.orderId.toString(),
    itemId: cancelled._id.toString(),
    previousStatus: item.status,
  });
  // On a bill the answer also says how the invoice changed, so the screen can show it.
  return correction
    ? {
        ...cancelled.toJSON(),
        invoice: {
          number: order.invoiceNumber,
          was: correction.was,
          now: correction.now,
          couponRemoved: correction.couponRemoved,
        },
      }
    : cancelled;
}

export async function listOrders(ctx: RequestContext, query: OrderFilterInput) {
  const repo = new OrdersRepository(ctx.restaurantId);
  const orders = await repo.findOrdersWithTable(await buildOrderFilter(repo, query));
  const items = await repo.findItemKitchenStates(orders.map((o) => o._id));

  const byOrder = new Map<string, KitchenSummary>();
  for (const item of items) {
    const key = item.orderId.toString();
    const summary = byOrder.get(key) ?? emptyKitchenSummary();
    if (item.status !== "cancelled") summary.active += 1;
    if (item.status === "served") summary.served += 1;
    else if (item.status === "ready") summary.ready += 1;
    else if (item.status === "preparing") summary.preparing += 1;
    else if (item.status === "pending") {
      if (item.kotRound != null) summary.pendingSent += 1;
      else summary.pendingUnsent += 1;
    }
    byOrder.set(key, summary);
  }

  return orders.map((o) => ({ ...o, kitchen: byOrder.get(o._id.toString()) ?? emptyKitchenSummary() }));
}

export async function archiveOrders(ctx: RequestContext, query: OrderFilterInput) {
  await requireOwner(ctx, "archive orders");
  const repo = new OrdersRepository(ctx.restaurantId);

  const orders = await repo.findOrdersForClearing(await buildOrderFilter(repo, query));
  if (orders.length === 0) return { archived: 0, deleted: 0 };

  const finished = orders.filter((o) => o.status === "closed" || o.status === "cancelled").map((o) => o._id);
  const openUnbilled = orders.filter((o) => o.status === "open" && !o.invoiceNumber).map((o) => o._id);
  const sent = new Set((await repo.findOrderIdsWithSentItems(openUnbilled)).map((id) => id.toString()));
  const testOrders = orders.filter((o) => openUnbilled.includes(o._id) && !sent.has(o._id.toString()));

  if (finished.length > 0) await repo.archiveOrders(finished);
  if (testOrders.length > 0) {
    await repo.deleteOrdersCascade(testOrders.map((o) => o._id));
    const tableIds = testOrders
      .filter((o) => o.orderType === "dine-in" && o.tableId)
      .map((o) => o.tableId as Types.ObjectId);
    if (tableIds.length > 0) await repo.releaseSeatedTables(tableIds);
  }

  await writeAudit(
    ctx,
    "order.archive",
    `Archived ${finished.length} and deleted ${testOrders.length} unsent ${query.type || "all"} order(s)`
  );
  return { archived: finished.length, deleted: testOrders.length };
}

async function getOrderWithTotals(ctx: RequestContext, orderId: string, sortItems: boolean) {
  const order = await getOwnedOrder(ctx, orderId);
  const repo = new OrdersRepository(ctx.restaurantId);
  const items = await repo.findItems(order._id, { sorted: sortItems });
  const restaurant = await repo.findRestaurant();
  const totals = totalsForOrder(order, items, restaurant);
  // Staff see which extra charges they can add or remove on this order.
  const appliedKeys = new Set(extraChargesFor(order, restaurant).map((c) => c.key));
  const extraChargeOptions =
    ctx.auth.role === "admin" && order.status === "open"
      ? (restaurant?.billingSettings?.extraCharges ?? [])
          .filter((c) => c.active)
          .map(({ key, name, type, value }) => ({ key, name, type, value, applied: appliedKeys.has(key) }))
      : [];
  const table = order.tableId ? await repo.findTable(order.tableId.toString()) : null;
  // The owner can hide pay options from guests; staff screens always see them.
  const guestOnly = ctx.auth.role === "table";
  const guestPay = {
    online: restaurant?.billingSettings?.guestPayOptions?.online !== false,
    upiQr: restaurant?.billingSettings?.guestPayOptions?.upiQr !== false,
    counter: restaurant?.billingSettings?.guestPayOptions?.counter !== false,
  };
  return {
    order,
    items,
    totals,
    tableCode: table?.code ?? null,
    extraChargeOptions,
    prepMessageTemplate: restaurant?.prepMessageTemplate || "",
    prepBufferMinutes: restaurant?.prepBufferMinutes ?? 2,
    guestOrderMode: restaurant?.kotSettings?.guestOrderMode ?? "auto",
    dineInPayment: paysUpfront(restaurant) ? "upfront" : "after",
    // Guests can pay this order themselves through the gateway (Razorpay), unless the owner hid it from guests.
    onlinePayment:
      (order.status === "open" || order.status === "billed") && (!guestOnly || guestPay.online)
        ? await onlinePaymentAvailable(ctx.restaurantId)
        : false,
    // Staff can show a Paytm QR made for the bill in the Settle dialog, which settles the bill by itself.
    paytmQr:
      ctx.auth.role === "admin" && (order.status === "open" || order.status === "billed")
        ? await paytmQrAvailable(ctx.restaurantId)
        : false,
    payment: {
      upiVpa: guestOnly && !guestPay.upiQr ? "" : (restaurant?.billingSettings?.upiVpa ?? ""),
      upiPayeeName: restaurant?.billingSettings?.upiPayeeName || restaurant?.name || "",
    },
    payOptions: { counter: !guestOnly || guestPay.counter },
  };
}

/** The guest's own orders in this table session (one per round when each is paid first), with their tokens. */
export async function listMyOrders(ctx: RequestContext) {
  if (ctx.auth.role !== "table" || !ctx.auth.sessionId) return [];
  const repo = new OrdersRepository(ctx.restaurantId);
  const orders = await repo.findOrdersBySession(ctx.auth.sessionId);
  const restaurant = await repo.findRestaurant();
  const rows = await Promise.all(
    orders.map(async (order) => {
      const items = (await repo.findItems(order._id)).filter((i) => i.status !== "cancelled");
      if (items.length === 0 && order._id.toString() !== ctx.auth.orderId) return null;
      const tokens = [...new Set(items.map((i) => i.tokenNumber).filter((n): n is number => n != null))].sort(
        (a, b) => a - b
      );
      return {
        orderId: order._id.toString(),
        status: order.status,
        current: order._id.toString() === ctx.auth.orderId,
        placedAt: order.checkinTime,
        itemCount: items.reduce((sum, i) => sum + i.quantity, 0),
        tokens,
        ready: items.length > 0 && items.every((i) => i.status === "ready" || i.status === "served"),
        served: items.length > 0 && items.every((i) => i.status === "served"),
        total: totalsForOrder(order, items, restaurant).grandTotal,
      };
    })
  );
  return rows.filter((r): r is NonNullable<typeof r> => r !== null);
}

export function getOrder(ctx: RequestContext, orderId: string) {
  return getOrderWithTotals(ctx, orderId, true);
}

export function getInvoice(ctx: RequestContext, orderId: string) {
  return getOrderWithTotals(ctx, orderId, false);
}

export async function getInvoicePdfData(ctx: RequestContext, orderId: string) {
  const order = await getOwnedOrder(ctx, orderId);
  const repo = new OrdersRepository(ctx.restaurantId);
  const items = await repo.findItems(order._id);
  const restaurant = await repo.findRestaurant();
  if (!restaurant) throw new HttpError(404, "Restaurant not found");
  const totals = totalsForOrder(order, items, restaurant);
  // Staff printing an unpaid invoice with Paytm as the gateway get the Paytm QR made for this bill (it settles itself).
  const qr =
    ctx.auth.role === "admin"
      ? await billQrForPrint(ctx.restaurantId, order, totals.grandTotal, restaurant.name)
      : null;
  const paytmQr = qr ? { link: qr.link, validTill: qrValidTill(qr.expiresAt, restaurant.timezone) } : null;
  return { restaurant, order, items, totals, paytmQr };
}

export async function listOrderCoupons(ctx: RequestContext, orderId: string) {
  const order = await getOwnedOrder(ctx, orderId);
  const repo = new OrdersRepository(ctx.restaurantId);
  const items = await repo.findItems(order._id);
  const restaurant = await repo.findRestaurant();
  if (!restaurant) throw new HttpError(404, "Restaurant not found");
  const { subtotal } = computeInvoiceTotals(items, restaurant.taxRates, 0);

  const coupons = await repo.findActiveCoupons();
  const now = Date.now();
  const phone = normalizePhone(order.customerPhone);

  const usable = await Promise.all(
    coupons
      .filter((c) => !(c.expiresAt && c.expiresAt.getTime() < now))
      .filter((c) => !(c.usageLimit !== undefined && c.usageLimit !== null && c.usedCount >= c.usageLimit))
      .map(async (c) => {
        const meetsMinimum = subtotal >= c.minOrderValue;
        const hasPhone = !!phone;
        let perCustomerOk = true;
        let perCustomerReason: string | null = null;
        if (hasPhone && c.perCustomerLimit !== undefined && c.perCustomerLimit !== null) {
          const used = await repo.countCouponRedemptionsByPhone(c._id, phone!);
          if (used >= c.perCustomerLimit) {
            perCustomerOk = false;
            perCustomerReason = "Already used the maximum number of times on this number";
          }
        }
        const eligible = meetsMinimum && hasPhone && perCustomerOk;
        return {
          code: c.code,
          type: c.type,
          value: c.value,
          minOrderValue: c.minOrderValue,
          maxDiscountAmount: c.maxDiscountAmount,
          eligible,
          discount: eligible ? computeDiscountAmount(c, subtotal) : 0,
          reason: !meetsMinimum
            ? `Needs a minimum order of ${c.minOrderValue.toFixed(2)}`
            : !hasPhone
              ? "Add a mobile number to this order first"
              : !perCustomerOk
                ? perCustomerReason
                : null,
        };
      })
  );
  usable.sort((a, b) => Number(b.eligible) - Number(a.eligible) || b.discount - a.discount);

  return { subtotal, coupons: usable };
}

export async function applyCoupon(ctx: RequestContext, orderId: string, code: string) {
  const order = await getOwnedOrder(ctx, orderId);
  // A bill that was made but is not paid yet takes a coupon too (the till fixes the amount before settling).
  if (order.status === "billed") return changeCouponOnBill(ctx, order, code);
  if (order.status !== "open") throw new HttpError(409, "A coupon can only be applied to an open order or an unpaid bill");

  const repo = new OrdersRepository(ctx.restaurantId);
  const items = await repo.findItems(order._id);
  const subtotal = items.filter((i) => i.status !== "cancelled").reduce((sum, i) => sum + i.total, 0);

  const coupon = await findValidCoupon(ctx.restaurantId, code.toUpperCase(), subtotal, order.customerPhone);
  const discountAmount = computeDiscountAmount(coupon, subtotal);

  order.couponCode = coupon.code;
  order.discountAmount = discountAmount;
  await repo.saveOrder(order);

  const restaurant = await repo.findRestaurant();
  const totals = computeInvoiceTotals(items, restaurant?.taxRates || [], discountAmount);
  return { order, totals };
}

export async function removeCoupon(ctx: RequestContext, orderId: string) {
  const order = await getOwnedOrder(ctx, orderId);
  if (order.status === "billed") return changeCouponOnBill(ctx, order, null);
  if (order.status !== "open") throw new HttpError(409, "A coupon can only be changed on an open order or an unpaid bill");

  const repo = new OrdersRepository(ctx.restaurantId);
  order.couponCode = undefined;
  order.discountAmount = 0;
  await repo.saveOrder(order);

  const items = await repo.findItems(order._id);
  const restaurant = await repo.findRestaurant();
  const totals = computeInvoiceTotals(items, restaurant?.taxRates || [], 0);
  return { order, totals };
}
