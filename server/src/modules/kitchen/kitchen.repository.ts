import { FilterQuery, HydratedDocument, Types } from "mongoose";

import FoodItem from "../../models/FoodItem";
import Order, { IOrder } from "../../models/Order";
import OrderItem, { IOrderItem, OrderItemStatus } from "../../models/OrderItem";
import Restaurant from "../../models/Restaurant";
import Printer from "../../models/Printer";
import Station from "../../models/Station";
import TableModel from "../../models/Table";

const ACTIVE_STATUSES: OrderItemStatus[] = ["pending", "preparing", "ready"];
const PAID_ORDER_WINDOW_MS = 12 * 60 * 60 * 1000;

export class KitchenRepository {
  constructor(private readonly restaurantId: string) {}

  private scoped<T>(filter: FilterQuery<T> = {}): FilterQuery<T> {
    return { ...filter, restaurantId: this.restaurantId } as FilterQuery<T>;
  }

  /** Orders the kitchen may still be working on: unpaid ones, and ones paid in the last 12 hours (paid before cooking). */
  findKitchenOrdersWithTable(tableId?: string) {
    const filter: FilterQuery<IOrder> = {
      $or: [
        { status: { $in: ["open", "billed"] } },
        { status: "closed", checkoutTime: { $gte: new Date(Date.now() - PAID_ORDER_WINDOW_MS) } },
      ],
    };
    if (tableId) filter.tableId = tableId;
    return Order.find(this.scoped(filter)).populate("tableId", "code");
  }

  findActiveItems(orderIds: Types.ObjectId[], stationId?: string) {
    return OrderItem.find(
      this.scoped<IOrderItem>({
        orderId: { $in: orderIds },
        status: { $in: ACTIVE_STATUSES },
        ...(stationId && { stationId }),
      })
    ).sort({ createdAt: 1 });
  }

  findOrder(orderId: Types.ObjectId | string) {
    return Order.findOne(this.scoped<IOrder>({ _id: orderId }));
  }

  findPrepTimes(foodItemIds: Types.ObjectId[]) {
    return FoodItem.find(this.scoped({ _id: { $in: foodItemIds } }))
      .select("prepTimeMinutes")
      .lean();
  }

  async pushEstimate(orderId: Types.ObjectId, readyAt: Date) {
    await Order.updateOne(
      this.scoped<IOrder>({
        _id: orderId,
        $or: [{ estimatedReadyAt: null }, { estimatedReadyAt: { $lt: readyAt } }],
      }),
      { $set: { estimatedReadyAt: readyAt } }
    );
  }

  /** Whether the restaurant has set up any kitchen station. */
  async hasStations(): Promise<boolean> {
    return !!(await Station.exists(this.scoped({})));
  }

  /** Whether a printer is set to take the KOTs of dishes that have no station (Printers: Fallback KOTs). */
  async hasFallbackPrinter(): Promise<boolean> {
    return !!(await Printer.exists(this.scoped({ isActive: true, printsUnroutedKots: true })));
  }

  /**
   * Dishes that are waiting to be sent and have no station skip the kitchen: they get no KOT and are marked served
   * (`servedDirect`) at once. Returns the ones this call served.
   */
  async serveStationlessItems(orderId: Types.ObjectId): Promise<IOrderItem[]> {
    const waiting = await OrderItem.find(
      this.scoped<IOrderItem>({ orderId, status: "pending", kotRound: null, stationId: null })
    ).select("_id");
    if (waiting.length === 0) return [];
    const servedAt = new Date();
    await OrderItem.updateMany(
      this.scoped<IOrderItem>({ _id: { $in: waiting.map((i) => i._id) }, status: "pending", kotRound: null }),
      { $set: { status: "served", servedAt, servedDirect: true } }
    );
    // Only what this call changed (another send may have got to some of them first).
    return OrderItem.find(
      this.scoped<IOrderItem>({ _id: { $in: waiting.map((i) => i._id) }, status: "served", servedDirect: true, servedAt })
    );
  }

  hasUnsentItems(orderId: Types.ObjectId) {
    return OrderItem.exists(this.scoped<IOrderItem>({ orderId, status: "pending", kotRound: null }));
  }

  async nextKotRound(orderId: Types.ObjectId): Promise<number> {
    const latest = await OrderItem.findOne(this.scoped<IOrderItem>({ orderId, kotRound: { $ne: null } }))
      .sort({ kotRound: -1 })
      .select("kotRound");
    await Order.updateOne(this.scoped<IOrder>({ _id: orderId }), { $max: { kotSeq: latest?.kotRound ?? 0 } });
    const order = await Order.findOneAndUpdate(
      this.scoped<IOrder>({ _id: orderId }),
      { $inc: { kotSeq: 1 } },
      { new: true, projection: { kotSeq: 1 } }
    );
    return order!.kotSeq!;
  }

  async claimUnsentItems(orderId: Types.ObjectId, round: number): Promise<number> {
    const result = await OrderItem.updateMany(this.scoped<IOrderItem>({ orderId, status: "pending", kotRound: null }), {
      $set: { kotRound: round, kotPrintedAt: new Date() },
    });
    return result.modifiedCount;
  }

  setRoundToken(orderId: Types.ObjectId, round: number, tokenNumber: number) {
    return OrderItem.updateMany(this.scoped<IOrderItem>({ orderId, kotRound: round }), { $set: { tokenNumber } });
  }

  findRoundItems(orderId: Types.ObjectId, round: number) {
    return OrderItem.find(this.scoped<IOrderItem>({ orderId, kotRound: round }));
  }

  transitionItem(itemId: string, from: FilterQuery<IOrderItem>, update: Partial<IOrderItem>) {
    return OrderItem.findOneAndUpdate(
      this.scoped<IOrderItem>({ _id: itemId, ...from }),
      { $set: update },
      { new: true }
    );
  }

  /**
   * Moves some plates of a line on to a new status: the line keeps the other plates and the moved plates become their
   * own item (same round, token and choices), so each plate can be at its own step. Returns the item holding the moved
   * plates, and `from` (the line as it was, with how many plates it had) when the line had to be split.
   */
  async transitionPlates(
    itemId: string,
    from: FilterQuery<IOrderItem>,
    update: Partial<IOrderItem>,
    quantity?: number
  ): Promise<{ item: HydratedDocument<IOrderItem>; split: { fromId: string; fraction: number } | null } | null> {
    const line = await OrderItem.findOne(this.scoped<IOrderItem>({ _id: itemId, ...from }));
    if (!line) return null;
    if (quantity === undefined || quantity >= line.quantity) {
      const moved = await this.transitionItem(itemId, from, update);
      return moved ? { item: moved, split: null } : null;
    }
    const round = (n: number) => Math.round(n * 100) / 100;
    const remaining = line.quantity - quantity;
    const freeBefore = line.complimentary ? line.quantity : Math.min(line.quantity, line.freeQty ?? 0);
    const freeLeft = Math.min(freeBefore, remaining);
    const freeMoved = freeBefore - freeLeft;
    const changed = await OrderItem.updateOne(
      this.scoped<IOrderItem>({ _id: itemId, ...from, quantity: line.quantity }),
      {
        $set: {
          quantity: remaining,
          freeQty: freeLeft,
          complimentary: freeLeft >= remaining && freeLeft > 0,
          total: round(line.unitPrice * (remaining - freeLeft)),
        },
      }
    );
    if (changed.modifiedCount !== 1) return null;
    const copy = line.toObject() as unknown as Record<string, unknown>;
    delete copy._id;
    delete copy.createdAt;
    delete copy.updatedAt;
    const item = await OrderItem.create({
      ...copy,
      ...update,
      quantity,
      freeQty: freeMoved,
      complimentary: false,
      total: round(line.unitPrice * (quantity - freeMoved)),
    });
    return { item, split: { fromId: itemId, fraction: quantity / line.quantity } };
  }

  findRestaurant(fields?: string) {
    const query = Restaurant.findById(this.restaurantId);
    return fields ? query.select(fields) : query;
  }

  findTableCode(tableId: Types.ObjectId) {
    return TableModel.findOne(this.scoped({ _id: tableId })).select("code");
  }

  setPriority(orderId: Types.ObjectId, priority: string) {
    return Order.updateOne(this.scoped<IOrder>({ _id: orderId }), { $set: { priority } });
  }

  /** Sets the priority of one ticket (a token) of an order, leaving the order's other tickets as they are. */
  setTicketPriority(orderId: Types.ObjectId, ticket: string, priority: string) {
    return Order.updateOne(this.scoped<IOrder>({ _id: orderId }), { $set: { [`ticketPriority.${ticket}`]: priority } });
  }
}
