import { describeError, logger } from "../utils/logger";

interface OrderRef {
  restaurantId: string;
  orderId: string;
}

export interface DomainEvents {
  // customerBirthday ("MM-DD") is only ever set by the dine-in guest flow - optional, and only
  // used to fill in a new customer's birthday on first link (see customers.handlers.ts).
  "order.created": OrderRef & { customerBirthday?: string };
  // Fired when a guest fills in (or completes) their name/phone/birthday from the menu page after
  // skipping it initially - lets a still-unlinked order get linked to a customer after the fact.
  "order.customerUpdated": OrderRef & { customerBirthday?: string };
  "order.itemsAdded": OrderRef & { itemIds: string[]; addedByRole: "admin" | "chef" | "table" | "kiosk" };
  "order.itemCancelled": OrderRef & { itemId: string; previousStatus: string };
  /** Some plates of an item were split off into a new item (to be cancelled): `fraction` of its stock use moves too. */
  "order.itemSplit": OrderRef & { fromItemId: string; toItemId: string; fraction: number };
  "order.kotSent": OrderRef & { round: number; tokenNumber: number; itemIds: string[]; silent?: boolean };
  /** Dishes with no station: no KOT, marked served when sent. Stock is used as for a KOT. */
  "order.itemsServedDirect": OrderRef & { itemIds: string[] };
  "order.billed": OrderRef;
  "order.settled": OrderRef;
  "order.cancelled": OrderRef & {
    voided: boolean;
    /** The dishes the kitchen had already started when the whole order was cancelled (they are written off, the rest are put back). */
    cookedItemIds?: string[];
  };
  "booking.requested": { restaurantId: string; bookingId: string };
  "booking.confirmed": { restaurantId: string; bookingId: string };
  "booking.cancelled": { restaurantId: string; bookingId: string; status: "cancelled" | "no_show" };
}

export type DomainEventName = keyof DomainEvents;

type Handler<K extends DomainEventName> = (payload: DomainEvents[K]) => void | Promise<void>;

const handlers = new Map<DomainEventName, Set<Handler<DomainEventName>>>();

export function on<K extends DomainEventName>(event: K, handler: Handler<K>): () => void {
  const set = handlers.get(event) ?? new Set();
  set.add(handler as Handler<DomainEventName>);
  handlers.set(event, set);
  return () => set.delete(handler as Handler<DomainEventName>);
}

export async function emit<K extends DomainEventName>(event: K, payload: DomainEvents[K]): Promise<void> {
  for (const handler of handlers.get(event) ?? []) {
    try {
      await handler(payload);
    } catch (err) {
      logger.error("event handler failed", { event, ...describeError(err) });
    }
  }
}
