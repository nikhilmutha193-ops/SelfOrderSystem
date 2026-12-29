import { Schema, Types } from "mongoose";

/**
 * A mobile number that sign-in codes for one login are texted to. A login can have several (one for each person who
 * authorises its sign-ins), and each remembers who put it there, because that is who the audit log names when a code
 * texted to that number is used. Used inside `Admin` and `Chef`.
 */
export interface IOtpContact {
  _id: Types.ObjectId;
  /** 12 digits, starting 91. Shown to the admin only hidden (`******3210`). */
  mobile: string;
  /** Whose phone it is, as the authoriser typed it ("Ravi, manager"). Optional. */
  name: string;
  addedById: Types.ObjectId;
  addedByName: string;
  addedAt: Date;
}

export const otpContactSchema = new Schema<IOtpContact>({
  mobile: { type: String, required: true },
  name: { type: String, default: "" },
  addedById: { type: Schema.Types.ObjectId, required: true },
  addedByName: { type: String, required: true },
  addedAt: { type: Date, default: Date.now },
});
