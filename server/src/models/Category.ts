import { model, Schema, Types } from "mongoose";

export interface ICategory {
  _id: Types.ObjectId;
  restaurantId: Types.ObjectId;
  name: string;
  description?: string;
  translations?: Record<string, { name?: string; description?: string }>;
  isActive: boolean;
  defaultStationId?: Types.ObjectId | null;
  /** Dishes of this category ask "Before meal or after meal?" when they are ordered (beverages, desserts...). */
  askServeTiming?: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const categorySchema = new Schema<ICategory>(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: "Restaurant", required: true, index: true },
    name: { type: String, required: true, trim: true },
    description: { type: String, default: "" },
    translations: { type: Schema.Types.Mixed, default: {} },
    isActive: { type: Boolean, default: true },
    defaultStationId: { type: Schema.Types.ObjectId, ref: "Station", default: null },
    askServeTiming: { type: Boolean, default: false },
  },
  { timestamps: true }
);

export default model<ICategory>("Category", categorySchema);
