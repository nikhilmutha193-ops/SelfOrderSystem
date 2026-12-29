import { model, Schema, Types } from "mongoose";

import { IOtpContact, otpContactSchema } from "./OtpContact";

export interface IChef {
  _id: Types.ObjectId;
  restaurantId: Types.ObjectId;
  username: string;
  passwordHash: string;
  password: string;
  tokenVersion: number;
  /** Sign-in codes (OTP) are allowed for this chef, as an alternative to the password. See `Admin.otpEnabled`. */
  otpEnabled?: boolean;
  otpAuthorizedById?: Types.ObjectId | null;
  otpAuthorizedByName?: string;
  otpAuthorizedAt?: Date | null;
  /** Where sign-in codes are texted (up to 5 numbers, each with who added it). See `Admin.otpContacts`. */
  otpContacts?: IOtpContact[];
  stationId?: Types.ObjectId | null;
  createdAt: Date;
  updatedAt: Date;
}

const chefSchema = new Schema<IChef>(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: "Restaurant", required: true, index: true },
    username: { type: String, required: true, trim: true },
    passwordHash: { type: String, required: true },
    password: { type: String, required: true },
    tokenVersion: { type: Number, default: 0 },
    otpEnabled: { type: Boolean, default: false },
    otpAuthorizedById: { type: Schema.Types.ObjectId, default: null },
    otpAuthorizedByName: { type: String, default: "" },
    otpAuthorizedAt: { type: Date, default: null },
    otpContacts: { type: [otpContactSchema], default: [] },
    stationId: { type: Schema.Types.ObjectId, ref: "Station", default: null },
  },
  { timestamps: true }
);

chefSchema.index({ restaurantId: 1, username: 1 }, { unique: true });

export default model<IChef>("Chef", chefSchema);
