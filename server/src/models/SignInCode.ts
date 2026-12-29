import { model, Schema, Types } from "mongoose";

/** Whose sign-in the code is for: an admin-portal login (any `Admin`) or a kitchen `Chef`. */
export type SignInCodeKind = "admin" | "chef";

/**
 * `two-step`: the second step after the password, for logins of the admin portal (and the owner).
 * `login`: signs a cashier, captain, inventory or chef login in on its own, as an alternative to the password.
 */
export type SignInCodePurpose = "login" | "two-step";

/** `manual`: an authoriser issued it and handed it over. `sms`: it was texted to one of the mobile numbers an authoriser set for the login. */
export type SignInCodeChannel = "manual" | "sms" | "whatsapp";

/**
 * A one-time sign-in code (6 letters and digits) that someone who may authorise sign-ins issued for one login.
 * Only a keyed hash of the code is kept, so it can be found when it is typed but never read back; it is shown once,
 * to whoever issued it. Every code is different, so a code always names the login it was issued for and (with
 * `issuedBy`) who authorised it, which is what the audit log records when it is used. Used, expired and revoked codes
 * stay for a month as a record, then drop out by themselves. Deliberately not in backups.
 */
export interface ISignInCode {
  _id: Types.ObjectId;
  restaurantId: Types.ObjectId;
  targetKind: SignInCodeKind;
  targetId: Types.ObjectId;
  targetName: string;
  purpose: SignInCodePurpose;
  codeHash: string;
  issuedById: Types.ObjectId;
  issuedByName: string;
  /** The login authorised itself (the owner issuing their own second-step codes). */
  selfIssued: boolean;
  channel?: SignInCodeChannel;
  /** For a texted code: the hidden mobile it went to (`******3210`). */
  sentTo?: string;
  /** For a texted code: whose phone that is, as the authoriser named it (empty when no name was given). */
  sentToName?: string;
  expiresAt: Date;
  usedAt?: Date | null;
  revokedAt?: Date | null;
  revokedByName?: string;
  createdAt: Date;
  updatedAt: Date;
}

const signInCodeSchema = new Schema<ISignInCode>(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: "Restaurant", required: true, index: true },
    targetKind: { type: String, enum: ["admin", "chef"], required: true },
    targetId: { type: Schema.Types.ObjectId, required: true },
    targetName: { type: String, required: true },
    purpose: { type: String, enum: ["login", "two-step"], required: true },
    codeHash: { type: String, required: true },
    issuedById: { type: Schema.Types.ObjectId, ref: "Admin", required: true },
    issuedByName: { type: String, required: true },
    selfIssued: { type: Boolean, default: false },
    channel: { type: String, enum: ["manual", "sms", "whatsapp"], default: "manual" },
    sentTo: { type: String, default: "" },
    sentToName: { type: String, default: "" },
    expiresAt: { type: Date, required: true },
    usedAt: { type: Date, default: null },
    revokedAt: { type: Date, default: null },
    revokedByName: { type: String, default: "" },
  },
  { timestamps: true }
);

// One code can never belong to two logins, so a typed code names exactly one person.
signInCodeSchema.index({ restaurantId: 1, codeHash: 1 }, { unique: true });
signInCodeSchema.index({ restaurantId: 1, targetKind: 1, targetId: 1, createdAt: -1 });
// A month after it expires the record goes (the audit log keeps the history).
signInCodeSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 30 * 24 * 60 * 60 });

export default model<ISignInCode>("SignInCode", signInCodeSchema);
