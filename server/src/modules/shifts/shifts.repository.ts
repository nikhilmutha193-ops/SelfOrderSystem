import { FilterQuery, Types } from "mongoose";

import Category from "../../models/Category";
import DayClose, { IDayClose } from "../../models/DayClose";
import FoodItem from "../../models/FoodItem";
import Order, { IOrder } from "../../models/Order";
import OrderItem, { IOrderItem } from "../../models/OrderItem";
import Refund from "../../models/Refund";
import Restaurant from "../../models/Restaurant";
import Shift, { IShift } from "../../models/Shift";

export class ShiftsRepository {
  constructor(private readonly restaurantId: string) {}

  private scoped<T>(filter: FilterQuery<T> = {}): FilterQuery<T> {
    return { ...filter, restaurantId: this.restaurantId } as FilterQuery<T>;
  }

  findRestaurant() {
    return Restaurant.findById(this.restaurantId).select("dayEndTime timezone name");
  }

  findOpenShift() {
    return Shift.findOne(this.scoped<IShift>({ isOpen: true }));
  }

  createShift(data: Partial<IShift>) {
    return Shift.create({ ...data, restaurantId: this.restaurantId });
  }

  listShifts(limit: number) {
    return Shift.find(this.scoped<IShift>()).sort({ openedAt: -1 }).limit(limit).lean();
  }

  /** Shifts that were open at any time between two moments, newest first. */
  listShiftsBetween(start: Date | null, end: Date | null, limit: number) {
    const filter: FilterQuery<IShift> = {};
    if (end) filter.openedAt = { $lt: end };
    if (start) filter.$or = [{ closedAt: null }, { closedAt: { $gte: start } }];
    return Shift.find(this.scoped<IShift>(filter)).sort({ openedAt: -1 }).limit(limit).lean();
  }

  /**
   * Every cash in / out entry of every shift whose own time falls between `start` and `end`, newest first. The totals cover
   * the whole filter (not just the rows returned) and `people` lists who made entries in the period, whatever the type or
   * person filter, so the person pick keeps its choices.
   */
  async listCashMovements(
    filter: { start: Date | null; end: Date | null; type?: "in" | "out"; person?: string },
    limit: number
  ) {
    const at: Record<string, Date> = {};
    if (filter.start) at.$gte = filter.start;
    if (filter.end) at.$lt = filter.end;
    const narrow: Record<string, unknown> = {};
    if (filter.type) narrow["cashMovements.type"] = filter.type;
    if (filter.person) narrow["cashMovements.byName"] = filter.person;
    const [result] = await Shift.aggregate<{
      rows: { shiftId: Types.ObjectId; shiftOpenedAt: Date; shiftOpenedByName?: string; movement: IShift["cashMovements"][number] }[];
      totals: { _id: "in" | "out"; amount: number; count: number }[];
      people: { _id: string | null }[];
    }>([
      { $match: { restaurantId: new Types.ObjectId(this.restaurantId), "cashMovements.0": { $exists: true } } },
      { $unwind: "$cashMovements" },
      ...(Object.keys(at).length ? [{ $match: { "cashMovements.at": at } }] : []),
      {
        $facet: {
          people: [{ $group: { _id: "$cashMovements.byName" } }],
          rows: [
            { $match: narrow },
            { $sort: { "cashMovements.at": -1, _id: -1 } },
            { $limit: limit },
            {
              $project: {
                _id: 0,
                shiftId: "$_id",
                shiftOpenedAt: "$openedAt",
                shiftOpenedByName: "$openedByName",
                movement: "$cashMovements",
              },
            },
          ],
          totals: [
            { $match: narrow },
            { $group: { _id: "$cashMovements.type", amount: { $sum: "$cashMovements.amount" }, count: { $sum: 1 } } },
          ],
        },
      },
    ]);
    return result ?? { rows: [], totals: [], people: [] };
  }

  findShiftsOverlapping(start: Date, end: Date) {
    return Shift.find(
      this.scoped<IShift>({ openedAt: { $lt: end }, $or: [{ closedAt: null }, { closedAt: { $gte: start } }] })
    )
      .sort({ openedAt: 1 })
      .lean();
  }

  async cashReceivedBetween(start: Date, end: Date): Promise<number> {
    const [row] = await Order.aggregate<{ total: number }>([
      { $match: { restaurantId: new Types.ObjectId(this.restaurantId), status: "closed" } },
      { $unwind: "$payments" },
      { $match: { "payments.method": "cash", "payments.at": { $gte: start, $lt: end } } },
      { $group: { _id: null, total: { $sum: "$payments.amount" } } },
    ]);
    return row?.total ?? 0;
  }

  /** Cash handed back to guests as refunds: it leaves the drawer. */
  async cashRefundedBetween(start: Date, end: Date): Promise<number> {
    const [row] = await Refund.aggregate<{ total: number }>([
      {
        $match: {
          restaurantId: new Types.ObjectId(this.restaurantId),
          method: "cash",
          createdAt: { $gte: start, $lt: end },
        },
      },
      { $group: { _id: null, total: { $sum: "$amount" } } },
    ]);
    return row?.total ?? 0;
  }

  findPaidOrders(start: Date, end: Date) {
    return Order.find(this.scoped<IOrder>({ status: "closed", checkoutTime: { $gte: start, $lt: end } })).lean();
  }

  findBilledOrders(start: Date, end: Date) {
    return Order.find(this.scoped<IOrder>({ billedAt: { $gte: start, $lt: end }, invoiceNumber: { $type: "string" } }))
      .sort({ invoiceNumber: 1 })
      .lean();
  }

  findVoidedOrders(start: Date, end: Date) {
    return Order.find(this.scoped<IOrder>({ voidedAt: { $gte: start, $lt: end } })).lean();
  }

  findCancelledBills(start: Date, end: Date) {
    return Order.find(
      this.scoped<IOrder>({
        cancelledAt: { $gte: start, $lt: end },
        voidedAt: null,
        invoiceNumber: { $type: "string" },
      })
    ).lean();
  }

  findUnsettledBefore(end: Date) {
    return Order.find(this.scoped<IOrder>({ status: { $in: ["open", "billed"] }, checkinTime: { $lt: end } }))
      .sort({ checkinTime: 1 })
      .lean();
  }

  findItemsForOrders(orderIds: Types.ObjectId[]) {
    return OrderItem.find(this.scoped<IOrderItem>({ orderId: { $in: orderIds }, status: { $ne: "cancelled" } })).lean();
  }

  async categoryNamesForFoods(foodIds: Types.ObjectId[]): Promise<Map<string, string>> {
    const foods = await FoodItem.find(this.scoped({ _id: { $in: foodIds } }))
      .select("categoryId")
      .lean();
    const categories = await Category.find(this.scoped({ _id: { $in: foods.map((f) => f.categoryId) } }))
      .select("name")
      .lean();
    const categoryName = new Map(categories.map((c) => [c._id.toString(), c.name]));
    return new Map(foods.map((f) => [f._id.toString(), categoryName.get(f.categoryId.toString()) ?? "Uncategorised"]));
  }

  findDayClose(businessDate: string) {
    return DayClose.findOne(this.scoped<IDayClose>({ businessDate })).lean();
  }

  createDayClose(data: Partial<IDayClose>) {
    return DayClose.create({ ...data, restaurantId: this.restaurantId });
  }

  listDayCloses(limit: number) {
    return DayClose.find(this.scoped<IDayClose>()).sort({ businessDayStart: -1 }).limit(limit).select("-report").lean();
  }
}
