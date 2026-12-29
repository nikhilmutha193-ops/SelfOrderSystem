import { on } from "../../core/events";
import {
  consumeDisposables,
  consumeForKot,
  settleCancelledItems,
  settleCancelledOrder,
  splitConsumption,
} from "./inventory.service";

let registered = false;

export function registerInventoryHandlers(): void {
  if (registered) return;
  registered = true;

  on("order.kotSent", async (event) => {
    await consumeForKot(event.restaurantId, event.itemIds);
    await consumeDisposables(event.restaurantId, event.orderId, event.itemIds);
  });

  // A dish with no station skips the kitchen but is still made from stock.
  on("order.itemsServedDirect", async (event) => {
    await consumeForKot(event.restaurantId, event.itemIds);
    await consumeDisposables(event.restaurantId, event.orderId, event.itemIds);
  });

  on("order.itemSplit", async (event) => {
    await splitConsumption(event.restaurantId, event.fromItemId, event.toItemId, event.fraction);
  });

  on("order.itemCancelled", async (event) => {
    await settleCancelledItems(event.restaurantId, [
      { itemId: event.itemId, cooked: event.previousStatus !== "pending" },
    ]);
  });

  on("order.cancelled", async (event) => {
    if (!event.voided) await settleCancelledOrder(event.restaurantId, event.orderId, event.cookedItemIds);
  });
}
