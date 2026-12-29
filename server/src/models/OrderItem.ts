import { model, Schema, Types } from "mongoose";

export type OrderItemStatus = "pending" | "preparing" | "ready" | "served" | "cancelled";

export interface IOrderItemComponent {
  foodItemId?: Types.ObjectId;
  name: string;
  quantity: number;
}

export interface IOrderItem {
  _id: Types.ObjectId;
  restaurantId: Types.ObjectId;
  orderId: Types.ObjectId;
  foodItemId?: Types.ObjectId;
  foodName: string;
  unitPrice: number;
  quantity: number;
  total: number;
  isJain: boolean;
  /** Beverages, desserts...: serve this before or after the meal (asked for categories that have it switched on). */
  serveWhen?: "before" | "with" | "after" | null;
  /** Staff marked this line to be packed (parcel), even on a dine-in order: it carries the dish's packaging charge. */
  isPacked?: boolean;
  modifiers: { groupName: string; label: string; priceDelta: number }[];
  note: string;
  status: OrderItemStatus;
  kotRound: number | null;
  tokenNumber: number | null;
  kotPrintedAt: Date | null;
  /** When the kitchen pressed Start (the Cooking step). Dishes that skipped Cooking have none. */
  preparingAt: Date | null;
  readyAt: Date | null;
  /** When the kitchen served the dish (or marked it ready with no Served step). Not set by paying or an offline sync. */
  servedAt: Date | null;
  /** The dish has no station, so it skipped the kitchen: no KOT was made for it and it was marked served when sent. */
  servedDirect?: boolean;
  cancelReason?: string;
  cancelNote?: string;
  complimentary?: boolean;
  /** Plates of this line that are free (the line keeps its quantity; only the rest is charged). */
  freeQty?: number;
  /** Units already refunded after payment. */
  refundedQty?: number;
  packagingCharge?: number;
  components?: IOrderItemComponent[];
  stationId?: Types.ObjectId | null;
  categoryId?: Types.ObjectId | null;
  categoryName?: string;
  complimentaryReason?: string;
  cancelledAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const orderItemSchema = new Schema<IOrderItem>(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: "Restaurant", required: true, index: true },
    orderId: { type: Schema.Types.ObjectId, ref: "Order", required: true, index: true },
    foodItemId: { type: Schema.Types.ObjectId, ref: "FoodItem" },
    foodName: { type: String, required: true },
    unitPrice: { type: Number, required: true, min: 0 },
    quantity: { type: Number, required: true, min: 1 },
    total: { type: Number, required: true, min: 0 },
    isJain: { type: Boolean, default: false },
    serveWhen: { type: String, enum: ["before", "with", "after"], default: null },
    isPacked: { type: Boolean, default: false },
    refundedQty: { type: Number, default: 0, min: 0 },
    modifiers: {
      type: [new Schema({ groupName: String, label: String, priceDelta: Number }, { _id: false })],
      default: [],
    },
    note: { type: String, default: "" },
    status: {
      type: String,
      enum: ["pending", "preparing", "ready", "served", "cancelled"],
      default: "pending",
      index: true,
    },
    kotRound: { type: Number, default: null },
    tokenNumber: { type: Number, default: null },
    kotPrintedAt: { type: Date, default: null },
    preparingAt: { type: Date, default: null },
    readyAt: { type: Date, default: null },
    servedAt: { type: Date, default: null },
    servedDirect: { type: Boolean },
    cancelReason: { type: String },
    complimentary: { type: Boolean, default: false },
    freeQty: { type: Number, default: 0, min: 0 },
    packagingCharge: { type: Number, default: 0, min: 0 },
    components: {
      type: [
        new Schema<IOrderItemComponent>(
          {
            foodItemId: { type: Schema.Types.ObjectId, ref: "FoodItem" },
            name: { type: String, required: true },
            quantity: { type: Number, required: true, min: 1 },
          },
          { _id: false }
        ),
      ],
      default: [],
    },
    stationId: { type: Schema.Types.ObjectId, ref: "Station", default: null },
    categoryId: { type: Schema.Types.ObjectId, ref: "Category", default: null },
    categoryName: { type: String, trim: true },
    complimentaryReason: { type: String, trim: true },
    cancelNote: { type: String, trim: true },
    cancelledAt: { type: Date, default: null },
  },
  { timestamps: true }
);

export default model<IOrderItem>("OrderItem", orderItemSchema);
