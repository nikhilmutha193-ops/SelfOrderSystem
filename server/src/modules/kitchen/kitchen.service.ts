import { Types } from "mongoose";

import { RequestContext } from "../../core/context";
import { emit } from "../../core/events";
import { IOrder, OrderPriority } from "../../models/Order";
import { isCafeFlow, paidBeforeKitchen, paysUpfront } from "../../utils/dineInPayment";
import { HttpError } from "../../utils/httpError";
import { nextTokenNumber } from "../../utils/kotQueue";
import { kotStepsOf } from "../../utils/kotSteps";
import { getOwnedOrder } from "../orders/orders.service";
import { enqueueBill, enqueueKot } from "../printing/printing.service";
import { KitchenRepository } from "./kitchen.repository";

const PRIORITY_RANK: Record<string, number> = { rush: 0, high: 1, normal: 2 };

export async function getKotQueue(ctx: RequestContext, tableId?: string, stationId?: string) {
  const repo = new KitchenRepository(ctx.restaurantId);
  const orders = await repo.findKitchenOrdersWithTable(tableId);
  const restaurant = await repo.findRestaurant("billingSettings serviceFlow kotSettings.steps");
  const steps = kotStepsOf(restaurant?.kotSettings);
  // Unpaid orders that are paid before cooking aren't the kitchen's yet.
  const waitingForPayment = new Set(
    orders.filter((o) => paidBeforeKitchen(o, restaurant)).map((o) => o._id.toString())
  );
  const items = (
    await repo.findActiveItems(
      orders.map((o) => o._id),
      stationId
    )
  ).filter((item) => !(item.kotRound == null && waitingForPayment.has(item.orderId.toString())));

  // Each dish carries its prep time (minutes, 0 = none set) so the kitchen screen can show it against the dish's clock.
  const foodIds = [...new Set(items.flatMap((i) => (i.foodItemId ? [i.foodItemId.toString()] : [])))];
  const prepOf = new Map(
    (await repo.findPrepTimes(foodIds.map((id) => new Types.ObjectId(id)))).map((f) => [
      f._id.toString(),
      f.prepTimeMinutes ?? 0,
    ])
  );
  const queueItems = items.map((item) =>
    Object.assign(item.toObject(), { prepMinutes: item.foodItemId ? (prepOf.get(item.foodItemId.toString()) ?? 0) : 0 })
  );

  const itemsByOrder = new Map<string, typeof queueItems>();
  for (const item of queueItems) {
    const key = item.orderId.toString();
    if (!itemsByOrder.has(key)) itemsByOrder.set(key, []);
    itemsByOrder.get(key)!.push(item);
  }

  return orders
    .map((order) => {
      const orderItems = itemsByOrder.get(order._id.toString()) ?? [];
      const numbers = orderItems.map((i) => i.tokenNumber).filter((n): n is number => typeof n === "number");
      return { order, items: orderItems, tokenNumber: numbers.length ? Math.min(...numbers) : null, steps };
    })
    .filter((group) => group.items.length > 0)
    .sort((a, b) => {
      const rank = (o: { priority?: string; ticketPriority?: Record<string, string> }) =>
        Math.min(
          PRIORITY_RANK[o.priority ?? "normal"] ?? 2,
          ...Object.values(o.ticketPriority ?? {}).map((p) => PRIORITY_RANK[p] ?? 2)
        );
      const pa = rank(a.order);
      const pb = rank(b.order);
      if (pa !== pb) return pa - pb;
      return (a.tokenNumber ?? Number.MAX_SAFE_INTEGER) - (b.tokenNumber ?? Number.MAX_SAFE_INTEGER);
    });
}

/**
 * Whether a dish with no station skips the kitchen (Settings → Kitchen tickets). The owner's choice wins; until it is
 * made this follows the setup: on when the restaurant has stations and no printer takes the unrouted dishes (a printer
 * set to "Fallback KOTs" means the owner sends them to a catch-all printer on purpose); off otherwise, since without
 * stations every dish would qualify.
 */
export async function skipsKitchenWithoutStation(
  repo: KitchenRepository,
  settings: { noStationServed?: boolean } | null | undefined
): Promise<boolean> {
  if (settings?.noStationServed !== undefined && settings?.noStationServed !== null) return settings.noStationServed;
  return (await repo.hasStations()) && !(await repo.hasFallbackPrinter());
}

export async function sendOrderToKitchen(
  restaurantId: string,
  order: Pick<IOrder, "_id" | "status"> & Partial<Pick<IOrder, "orderType" | "source" | "pickupNumber">>,
  options: { silent?: boolean; paid?: boolean } = {}
) {
  // A paid order normally has nothing left to send; `paid` is for orders paid before cooking.
  if (order.status !== "open" && order.status !== "billed" && !(options.paid && order.status === "closed")) {
    throw new HttpError(409, "This order is closed, so nothing can be sent to the kitchen");
  }
  const repo = new KitchenRepository(restaurantId);
  // Offline sales (`silent`) were paid at the till before they reached the server.
  if (!options.paid && !options.silent && order.orderType) {
    if (paidBeforeKitchen({ orderType: order.orderType, source: order.source }, await repo.findRestaurant("billingSettings serviceFlow"))) {
      throw new HttpError(
        409,
        order.source === "kiosk"
          ? "This kiosk order isn't paid yet. Take the payment and it goes to the kitchen."
          : "Guests pay when ordering here. Take the payment and the order goes to the kitchen."
      );
    }
  }
  const restaurant = await repo.findRestaurant("dayEndTime timezone prepBufferMinutes kotSettings");

  // Dishes with no station make no KOT: they are marked served as they are sent (stock is used all the same).
  // An offline sale (`silent`) already handled all of its dishes.
  const skipped =
    !options.silent && (await skipsKitchenWithoutStation(repo, restaurant?.kotSettings))
      ? await repo.serveStationlessItems(order._id)
      : [];
  if (skipped.length > 0) {
    await emit("order.itemsServedDirect", {
      restaurantId,
      orderId: order._id.toString(),
      itemIds: skipped.map((item) => item._id.toString()),
    });
  }
  const servedDirect = skipped.reduce((sum, item) => sum + item.quantity, 0);
  const nothingToSend = {
    round: null,
    items: [],
    ...(servedDirect > 0 && { servedDirect }),
    message:
      servedDirect > 0
        ? `No kitchen ticket needed: ${servedDirect} dish${servedDirect === 1 ? " has" : "es have"} no station, so ${servedDirect === 1 ? "it was" : "they were"} marked served`
        : "No new items to send to the kitchen",
  };
  if (!(await repo.hasUnsentItems(order._id))) return nothingToSend;
  const round = await repo.nextKotRound(order._id);
  if ((await repo.claimUnsentItems(order._id, round)) === 0) return nothingToSend;

  // A kiosk order's first ticket carries the pickup number the guest was given.
  const tokenNumber =
    round === 1 && order.pickupNumber
      ? order.pickupNumber
      : (
          await nextTokenNumber(
            restaurantId,
            restaurant?.dayEndTime,
            restaurant?.timezone,
            restaurant?.kotSettings?.tokenStart
          )
        ).tokenNumber;
  await repo.setRoundToken(order._id, round, tokenNumber);

  const items = await repo.findRoundItems(order._id, round);
  const prepTimes = await repo.findPrepTimes(items.filter((i) => i.foodItemId).map((i) => i.foodItemId!));
  const longest = Math.max(0, ...prepTimes.map((f) => f.prepTimeMinutes ?? 0));
  const buffer = restaurant?.prepBufferMinutes ?? 0;
  await repo.pushEstimate(order._id, new Date(Date.now() + (longest + buffer) * 60_000));

  await emit("order.kotSent", {
    restaurantId,
    orderId: order._id.toString(),
    round,
    tokenNumber,
    itemIds: items.map((item) => item._id.toString()),
    ...(options.silent && { silent: true }),
  });
  return { round, tokenNumber, items, ...(servedDirect > 0 && { servedDirect }) };
}

export async function printKot(ctx: RequestContext, orderId: string) {
  const order = await getOwnedOrder(ctx, orderId);
  return sendOrderToKitchen(ctx.restaurantId, order);
}

/** The dishes of a KOT round, or only `itemId` when one dish is reprinted on its own. */
async function roundItemsFor(repo: KitchenRepository, order: { _id: Types.ObjectId }, round: number, itemId?: string) {
  const items = await repo.findRoundItems(order._id, round);
  if (!itemId) return items;
  const item = items.find((i) => i._id.toString() === itemId);
  if (!item) throw new HttpError(404, "That dish is not on this KOT");
  return [item];
}

/** Prints the KOT of a round again with its own token; with `itemId`, only that dish. */
export async function reprintKot(ctx: RequestContext, orderId: string, round: number, itemId?: string) {
  const order = await getOwnedOrder(ctx, orderId);
  if (itemId) await roundItemsFor(new KitchenRepository(ctx.restaurantId), order, round, itemId);
  const queued = await enqueueKot(ctx.restaurantId, order._id, round, { reprint: true, itemId });
  if (queued === 0) throw new HttpError(409, "No printer is set up for this ticket");
  return { queued };
}

export async function sendGuestItemsIfAutomatic(restaurantId: string, orderId: string) {
  const repo = new KitchenRepository(restaurantId);
  const restaurant = await repo.findRestaurant("kotSettings billingSettings serviceFlow");
  // Guests who pay when ordering (or the cafe flow) wait for payment; sendPaidOrderToKitchen sends them then.
  if (restaurant?.kotSettings?.guestOrderMode === "accept" || paysUpfront(restaurant)) return;
  const order = await repo.findOrder(orderId);
  if (order) await sendOrderToKitchen(restaurantId, order);
}

/**
 * A settled order that is paid before cooking (kiosk, cafe flow, or pay-first dine-in) sends its items to the kitchen.
 * In the cafe flow the receipt prints afterwards, with the token the KOT got.
 */
export async function sendPaidOrderToKitchen(restaurantId: string, orderId: string) {
  const repo = new KitchenRepository(restaurantId);
  const order = await repo.findOrder(orderId);
  if (!order || order.status !== "closed") return;
  const restaurant = await repo.findRestaurant("billingSettings serviceFlow invoiceSettings");
  if (!paidBeforeKitchen(order, restaurant)) return;
  await sendOrderToKitchen(restaurantId, order, { paid: true });
  if (isCafeFlow(restaurant) && restaurant?.invoiceSettings?.autoPrintBill && !order.offline) {
    await enqueueBill(restaurantId, orderId);
  }
}

export async function getKotPdfData(ctx: RequestContext, orderId: string, round: number, itemId?: string) {
  const order = await getOwnedOrder(ctx, orderId);
  const repo = new KitchenRepository(ctx.restaurantId);
  const items = await roundItemsFor(repo, order, round, itemId);
  if (items.length === 0) throw new HttpError(404, "No KOT ticket found for that round");
  const restaurant = await repo.findRestaurant();
  if (!restaurant) throw new HttpError(404, "Restaurant not found");

  let tableCode: string | undefined;
  if (order.orderType === "dine-in" && order.tableId) {
    const table = await repo.findTableCode(order.tableId);
    tableCode = table?.code;
  }

  return { restaurant, order, round, items, tableCode, tokenNumber: items[0]?.tokenNumber ?? null };
}

async function stepsFor(repo: KitchenRepository) {
  return kotStepsOf((await repo.findRestaurant("kotSettings.steps"))?.kotSettings);
}

/** Runs a kitchen step on some plates of a line; when the line is split, the stock use is shared out too. */
async function stepPlates(
  ctx: RequestContext,
  repo: KitchenRepository,
  itemId: string,
  from: Parameters<KitchenRepository["transitionPlates"]>[1],
  update: Parameters<KitchenRepository["transitionPlates"]>[2],
  quantity?: number
) {
  const result = await repo.transitionPlates(itemId, from, update, quantity);
  if (!result) return null;
  if (result.split) {
    await emit("order.itemSplit", {
      restaurantId: ctx.restaurantId,
      orderId: result.item.orderId.toString(),
      fromItemId: result.split.fromId,
      toItemId: result.item._id.toString(),
      fraction: result.split.fraction,
    });
  }
  return result.item;
}

export async function startPreparingItem(ctx: RequestContext, itemId: string, quantity?: number) {
  const repo = new KitchenRepository(ctx.restaurantId);
  if (!(await stepsFor(repo)).preparing) {
    throw new HttpError(409, "The Cooking step is turned off. Mark the dish ready or served instead.");
  }
  const item = await stepPlates(
    ctx,
    repo,
    itemId,
    { status: "pending", kotRound: { $ne: null } },
    { status: "preparing", preparingAt: new Date() },
    quantity
  );
  if (!item) throw new HttpError(404, "Item not found, already in progress, or not yet sent to the kitchen");
  return item;
}

export async function markItemReady(ctx: RequestContext, itemId: string, quantity?: number) {
  const repo = new KitchenRepository(ctx.restaurantId);
  const steps = await stepsFor(repo);
  if (!steps.ready) throw new HttpError(409, "The Ready step is turned off. Mark the dish served instead.");
  // Without a Cooking step a dish can be marked ready as soon as it is sent; without a Served step ready is the last step.
  const from = steps.preparing ? { status: "preparing" as const } : { status: { $in: ["pending", "preparing"] }, kotRound: { $ne: null } };
  const item = await stepPlates(
    ctx,
    repo,
    itemId,
    from,
    steps.served
      ? { status: "ready", readyAt: new Date() }
      : { status: "served", readyAt: new Date(), servedAt: new Date() },
    quantity
  );
  if (!item) throw new HttpError(404, steps.preparing ? "Item is not currently preparing" : "Item is not waiting in the kitchen");
  return item;
}

export async function serveOrderItem(ctx: RequestContext, itemId: string, quantity?: number) {
  const item = await stepPlates(
    ctx,
    new KitchenRepository(ctx.restaurantId),
    itemId,
    { status: { $in: ["pending", "preparing", "ready"] } },
    { status: "served", servedAt: new Date() },
    quantity
  );
  if (!item) throw new HttpError(404, "Order item not found or already served/cancelled");
  return item;
}

export async function setOrderPriority(
  ctx: RequestContext,
  orderId: string,
  priority: OrderPriority,
  token?: number | null
) {
  const order = await getOwnedOrder(ctx, orderId);
  const repo = new KitchenRepository(ctx.restaurantId);
  // With a token the priority is for that ticket only; without one it is for the whole order, as it used to be.
  if (token !== undefined) await repo.setTicketPriority(order._id, token === null ? "unsent" : String(token), priority);
  else await repo.setPriority(order._id, priority);
  return { priority, token };
}
