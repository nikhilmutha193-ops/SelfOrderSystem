import { model, Schema, Types } from "mongoose";

import { PermissionLevel } from "../utils/permissions";
import { IOtpContact, otpContactSchema } from "./OtpContact";

/**
 * Which sign-in page a staff login belongs to. "admin" logins can use every page (subject to their access);
 * a cashier, captain or inventory login can only sign in on its own page.
 */
export type LoginArea = "admin" | "cashier" | "captain" | "inventory";
export const LOGIN_AREAS: LoginArea[] = ["admin", "cashier", "captain", "inventory"];

export interface IAdmin {
  _id: Types.ObjectId;
  restaurantId: Types.ObjectId;
  username: string;
  passwordHash: string;
  securityQuestion: string;
  securityAnswerHash: string;
  isOwner: boolean;
  loginArea: LoginArea;
  permissions: Map<string, PermissionLevel>;
  /** Below 2: pages added later (POS, Captain...) follow their parent module. See effectivePermissions. */
  modulesVersion?: number;
  tokenVersion: number;
  /**
   * Sign-in codes (OTP) are allowed for this login, by someone who may authorise sign-ins. For an admin-portal login
   * (and the owner) a code is the second step after the password; for any other login it is an alternative to the
   * password. Off by default: nothing changes until an authoriser turns it on.
   */
  otpEnabled?: boolean;
  otpAuthorizedById?: Types.ObjectId | null;
  otpAuthorizedByName?: string;
  otpAuthorizedAt?: Date | null;
  /**
   * The mobile numbers a sign-in code is texted to (up to 5, one for each person who authorises this login). Each keeps who
   * added it. Empty: codes are handed over by the authoriser.
   */
  otpContacts?: IOtpContact[];
  createdAt: Date;
  updatedAt: Date;
}

const adminSchema = new Schema<IAdmin>(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: "Restaurant", required: true, index: true },
    username: { type: String, required: true, trim: true },
    passwordHash: { type: String, required: true },
    securityQuestion: { type: String, required: true },
    securityAnswerHash: { type: String, required: true },
    isOwner: { type: Boolean, default: false },
    loginArea: { type: String, enum: LOGIN_AREAS, default: "admin" },
    tokenVersion: { type: Number, default: 0 },
    otpEnabled: { type: Boolean, default: false },
    otpAuthorizedById: { type: Schema.Types.ObjectId, default: null },
    otpAuthorizedByName: { type: String, default: "" },
    otpAuthorizedAt: { type: Date, default: null },
    otpContacts: { type: [otpContactSchema], default: [] },
    modulesVersion: { type: Number },
    permissions: {
      type: Map,
      of: { type: String, enum: ["view", "edit"] },
      default: () => ({}),
    },
  },
  { timestamps: true }
);

adminSchema.index({ restaurantId: 1, username: 1 }, { unique: true });

export default model<IAdmin>("Admin", adminSchema);
