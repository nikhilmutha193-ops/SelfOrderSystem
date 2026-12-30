import { FilterQuery, Types } from "mongoose";

import Category, { ICategory } from "../../models/Category";
import FoodItem, { IFoodItem } from "../../models/FoodItem";
import Order, { IOrder } from "../../models/Order";
import OrderItem, { IOrderItem } from "../../models/OrderItem";
import Recipe, { IRecipe } from "../../models/Recipe";
import Restaurant from "../../models/Restaurant";
import StockItem, { IStockItem } from "../../models/StockItem";

export class MenuEngineeringRepository {
  constructor(private readonly restaurantId: string) {}

  private scoped<T>(filter: FilterQuery<T> = {}): FilterQuery<T> {
    return { ...filter, restaurantId: this.restaurantId } as FilterQuery<T>;
  }

  restaurantDay() {
    return Restaurant.findById(this.restaurantId).select("dayEndTime timezone").lean();
  }

  paidOrderIdsIn(checkoutTime: { $gte: Date; $lt?: Date }) {
    return Order.find(this.scoped<IOrder>({ status: "closed", checkoutTime }))
      .select("_id")
      .lean();
  }

  soldItems(orderIds: Types.ObjectId[]) {
    return OrderItem.find(this.scoped<IOrderItem>({ orderId: { $in: orderIds }, status: { $ne: "cancelled" } }))
      .select("orderId foodItemId foodName quantity total complimentary freeQty refundedQty modifiers kotPrintedAt createdAt")
      .lean();
  }

  foods() {
    return FoodItem.find(this.scoped<IFoodItem>()).select("name price isActive categoryId comboItems costPrice costMode modifierGroups").lean();
  }

  categories() {
    return Category.find(this.scoped<ICategory>()).select("name").lean();
  }

  recipes() {
    return Recipe.find(this.scoped<IRecipe>()).lean();
  }

  stockItems() {
    return StockItem.find(this.scoped<IStockItem>()).select("avgCost").lean();
  }
}
