import { ClientSession, FilterQuery, HydratedDocument, Types } from "mongoose";

import Admin from "../../models/Admin";
import Category from "../../models/Category";
import ChatMessage from "../../models/ChatMessage";
import Coupon from "../../models/Coupon";
import CouponRedemption from "../../models/CouponRedemption";
import FoodItem from "../../models/FoodItem";
import Order, { IOrder } from "../../models/Order";
import OrderItem, { IOrderItem } from "../../models/OrderItem";
import Restaurant from "../../models/Restaurant";
import TableModel from "../../models/Table";
import { ORDER_CANCELLED_REASON } from "../../utils/billLines";

export type NewOrder = Omit<Partial<IOrder>, "_id" | "restaurantId" | "createdAt" | "updatedAt">;
export type NewOrderItem = Omit<Partial<IOrderItem>, "_id" | "restaurantId" | "createdAt" | "updatedAt">;

export class OrdersRepository {
  constructor(private readonly restaurantId: string) {}

  private scoped<T>(filter: FilterQuery<T> = {}): FilterQuery<T> {
    return { ...filter, restaurantId: this.restaurantId } as FilterQuery<T>;
  }

  findOrder(orderId: string) {
    return Order.findOne(this.scoped<IOrder>({ _id: orderId }));
  }

  createOrder(data: NewOrder) {
    return Order.create({ ...data, restaurantId: this.restaurantId });
  }

  saveOrder(order: HydratedDocument<IOrder>, session?: ClientSession) {
    return order.save({ session });
  }

  async transitionOrder(
    orderId: Types.ObjectId,
    fromStatus: IOrder["status"],
    changes: Partial<IOrder>,
    session?: ClientSession,
    /** Fields to remove from the order (an `undefined` value in `changes` is ignored by Mongoose). */
    unset: (keyof IOrder)[] = []
  ): Promise<boolean> {
    const result = await Order.updateOne(
      this.scoped<IOrder>({ _id: orderId, status: fromStatus }),
      { $set: changes, ...(unset.length > 0 && { $unset: Object.fromEntries(unset.map((field) => [field, ""])) }) },
      { session }
    );
    return result.modifiedCount === 1;
  }

  findSessionOrder(tableId: Types.ObjectId, sessionId: string) {
    return Order.findOne(this.scoped<IOrder>({ tableId, sessionId, status: { $in: ["open", "billed"] } })).sort({
      createdAt: -1,
    });
  }

  findOrdersBySession(sessionId: string) {
    return Order.find(this.scoped<IOrder>({ sessionId, status: { $ne: "cancelled" } }))
      .sort({ checkinTime: 1 })
      .lean();
  }

  findInvoices(filter: FilterQuery<IOrder>) {
    return Order.find(this.scoped<IOrder>(filter)).sort({ billedAt: 1, checkoutTime: 1, invoiceNumber: 1 }).lean();
  }

  findClosedOrdersWithoutBill() {
    return Order.find(this.scoped<IOrder>({ status: "closed", $or: [{ bill: null }, { bill: { $exists: false } }] }));
  }

  archiveOrders(orderIds: Types.ObjectId[]) {
    return Order.updateMany(this.scoped<IOrder>({ _id: { $in: orderIds } }), { $set: { archivedAt: new Date() } });
  }

  findOrderIdsWithSentItems(orderIds: Types.ObjectId[]) {
    return OrderItem.find(
      this.scoped<IOrderItem>({
        orderId: { $in: orderIds },
        $or: [{ kotRound: { $ne: null } }, { servedDirect: true }],
      })
    ).distinct("orderId");
  }

  findOrdersWithTable(filter: FilterQuery<IOrder>) {
    return Order.find(this.scoped(filter)).sort({ checkinTime: -1 }).populate("tableId", "code").lean();
  }

  findOrdersForClearing(filter: FilterQuery<IOrder>) {
    return Order.find(this.scoped(filter)).select("_id tableId orderType status invoiceNumber");
  }

  async deleteOrdersCascade(orderIds: Types.ObjectId[]) {
    await OrderItem.deleteMany(this.scoped<IOrderItem>({ orderId: { $in: orderIds } }));
    await ChatMessage.deleteMany(this.scoped({ orderId: { $in: orderIds } }));
    await Order.deleteMany(this.scoped<IOrder>({ _id: { $in: orderIds } }));
  }

  findItems(orderId: Types.ObjectId, options: { sorted?: boolean; session?: ClientSession } = {}) {
    const query = OrderItem.find(this.scoped<IOrderItem>({ orderId }));
    if (options.session) query.session(options.session);
    return options.sorted ? query.sort({ kotRound: 1, createdAt: 1 }) : query;
  }

  findItemKitchenStates(orderIds: Types.ObjectId[]) {
    return OrderItem.find(this.scoped<IOrderItem>({ orderId: { $in: orderIds } }))
      .select("orderId status kotRound")
      .lean();
  }

  moveItems(itemIds: Types.ObjectId[], toOrderId: Types.ObjectId) {
    return OrderItem.updateMany(this.scoped<IOrderItem>({ _id: { $in: itemIds } }), { $set: { orderId: toOrderId } });
  }

  moveAllItems(fromOrderId: Types.ObjectId, toOrderId: Types.ObjectId) {
    return OrderItem.updateMany(this.scoped<IOrderItem>({ orderId: fromOrderId }), { $set: { orderId: toOrderId } });
  }

  /** Sets how many plates of a line are free; the line keeps its quantity and only the rest is charged. */
  setItemFreeQty(item: IOrderItem, freeQty: number, reason: string) {
    return OrderItem.findOneAndUpdate(
      this.scoped<IOrderItem>({ _id: item._id, status: { $ne: "cancelled" } }),
      {
        $set: {
          freeQty,
          complimentary: freeQty >= item.quantity,
          complimentaryReason: reason,
          total: Math.round(item.unitPrice * (item.quantity - freeQty) * 100) / 100,
        },
      },
      { new: true }
    );
  }

  setItemPacked(itemId: Types.ObjectId, packed: boolean, packagingCharge: number) {
    return OrderItem.findOneAndUpdate(
      this.scoped<IOrderItem>({ _id: itemId, status: { $ne: "cancelled" } }),
      { $set: { isPacked: packed, packagingCharge } },
      { new: true }
    );
  }

  findItem(itemId: string) {
    return OrderItem.findOne(this.scoped<IOrderItem>({ _id: itemId }));
  }

  findItemTotals(orderIds: Types.ObjectId[]) {
    return OrderItem.find(this.scoped<IOrderItem>({ orderId: { $in: orderIds } }))
      .select("orderId status total")
      .lean();
  }

  createItem(data: NewOrderItem) {
    return OrderItem.create({ ...data, restaurantId: this.restaurantId });
  }

  cancelItem(itemId: string, reason?: string, note?: string, session?: ClientSession) {
    return OrderItem.findOneAndUpdate(
      this.scoped<IOrderItem>({ _id: itemId, status: { $ne: "cancelled" } }),
      { $set: { status: "cancelled", cancelReason: reason, cancelNote: note, cancelledAt: new Date() } },
      { new: true, session }
    );
  }

  /**
   * Cancels some plates of a line: the line keeps the other plates (with its price, free plates and packaging worked
   * out again) and a new cancelled item carries the cancelled ones, so every plate has its own record.
   */
  async splitCancelledPlates(
    item: HydratedDocument<IOrderItem>,
    quantity: number,
    freeBefore: number,
    reason: string | undefined,
    note: string | undefined,
    session?: ClientSession
  ) {
    const remaining = item.quantity - quantity;
    const freeLeft = Math.min(freeBefore, remaining);
    const original = item.toObject() as unknown as Record<string, unknown>;
    delete original._id;
    delete original.createdAt;
    delete original.updatedAt;
    const [cancelled] = await OrderItem.create(
      [
        {
          ...original,
          quantity,
          freeQty: freeBefore - freeLeft,
          complimentary: false,
          total: Math.round(item.unitPrice * (quantity - (freeBefore - freeLeft)) * 100) / 100,
          status: "cancelled",
          cancelReason: reason,
          cancelNote: note,
          cancelledAt: new Date(),
        },
      ],
      { session }
    );
    await OrderItem.updateOne(
      this.scoped<IOrderItem>({ _id: item._id }),
      {
        $set: {
          quantity: remaining,
          freeQty: freeLeft,
          complimentary: freeLeft >= remaining,
          total: Math.round(item.unitPrice * (remaining - freeLeft) * 100) / 100,
        },
      },
      { session }
    );
    return cancelled;
  }

  /**
   * Marks every dish of an order that is being cancelled (or whose paid bill is voided) as cancelled, whatever the
   * kitchen had done with it, so nothing of the order counts as a dish any more. A dish already cancelled keeps its own
   * reason. Returns the dishes the kitchen had started (anything past `pending`), which the stock handler writes off.
   */
  async cancelAllItems(orderId: Types.ObjectId): Promise<{ cookedIds: string[] }> {
    const live = await OrderItem.find(this.scoped<IOrderItem>({ orderId, status: { $ne: "cancelled" } }))
      .select("_id status")
      .lean();
    if (live.length === 0) return { cookedIds: [] };
    await OrderItem.updateMany(this.scoped<IOrderItem>({ _id: { $in: live.map((i) => i._id) } }), {
      $set: { status: "cancelled", cancelReason: ORDER_CANCELLED_REASON, cancelledAt: new Date() },
    });
    return { cookedIds: live.filter((i) => i.status !== "pending").map((i) => i._id.toString()) };
  }

  serveReadyItems(orderId: Types.ObjectId) {
    return OrderItem.updateMany(this.scoped<IOrderItem>({ orderId, status: "ready" }), {
      $set: { status: "served" },
    });
  }

  hasUnpaidOrders(tableId: Types.ObjectId) {
    return Order.exists(this.scoped<IOrder>({ tableId, status: { $in: ["open", "billed"] }, payAtCounter: { $ne: true } }));
  }

  findActiveFoodItems(foodItemIds: string[]) {
    return FoodItem.find(this.scoped({ _id: { $in: foodItemIds }, isActive: true }));
  }

  findFoodNames(foodItemIds: Types.ObjectId[]) {
    return FoodItem.find(this.scoped({ _id: { $in: foodItemIds } }))
      .select("name")
      .lean();
  }

  findCategoryStations(categoryIds: Types.ObjectId[]) {
    return Category.find(this.scoped({ _id: { $in: categoryIds } }))
      .select("defaultStationId name askServeTiming")
      .lean();
  }

  findTable(tableId: string) {
    return TableModel.findOne(this.scoped({ _id: tableId }));
  }

  occupyTable(tableId: Types.ObjectId) {
    return TableModel.updateOne(this.scoped({ _id: tableId }), {
      $set: { status: "occupied", occupiedAt: new Date() },
    });
  }

  releaseTable(tableId: Types.ObjectId) {
    return TableModel.updateOne(this.scoped({ _id: tableId }), {
      $set: { status: "available" },
      $unset: { sessionId: "", occupiedAt: "" },
    });
  }

  releaseSeatedTables(tableIds: Types.ObjectId[]) {
    return TableModel.updateMany(this.scoped({ _id: { $in: tableIds }, isGuest: false }), {
      $set: { status: "available" },
      $unset: { sessionId: "", occupiedAt: "" },
    });
  }

  findRestaurant(fields?: string) {
    const query = Restaurant.findById(this.restaurantId);
    return fields ? query.select(fields) : query;
  }

  findAdmin(adminId: string) {
    return Admin.findOne(this.scoped({ _id: adminId }));
  }

  findActiveCoupons() {
    return Coupon.find(this.scoped({ isActive: true })).sort({ code: 1 });
  }

  findCoupon(code: string) {
    return Coupon.findOne(this.scoped({ code }));
  }

  async claimCouponUse(couponId: Types.ObjectId, session: ClientSession): Promise<boolean> {
    const result = await Coupon.updateOne(
      this.scoped({
        _id: couponId,
        $or: [{ usageLimit: null }, { $expr: { $lt: ["$usedCount", "$usageLimit"] } }],
      }),
      { $inc: { usedCount: 1 } },
      { session }
    );
    return result.modifiedCount === 1;
  }

  releaseCouponUse(code: string, session?: ClientSession) {
    return Coupon.updateOne(this.scoped({ code, usedCount: { $gt: 0 } }), { $inc: { usedCount: -1 } }, { session });
  }

  countCouponRedemptionsByPhone(couponId: Types.ObjectId, phone: string) {
    return CouponRedemption.countDocuments(this.scoped({ couponId, phone }));
  }

  /** No-ops quietly if phone is empty - nothing meaningful to track per-customer without one. */
  recordCouponRedemption(couponId: Types.ObjectId, orderId: Types.ObjectId, phone: string, session: ClientSession) {
    if (!phone) return Promise.resolve();
    return CouponRedemption.create([{ restaurantId: this.restaurantId, couponId, orderId, phone }], { session }).then(
      () => undefined
    );
  }

  releaseCouponRedemption(orderId: Types.ObjectId, session?: ClientSession) {
    return CouponRedemption.deleteOne(this.scoped({ orderId }), { session });
  }
}
