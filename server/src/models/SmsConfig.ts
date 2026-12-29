import { model, Schema, Types } from "mongoose";

/**
 * The Fast2SMS settings the owner enters in the admin (Restaurant Settings → Text messages): the API key, sealed with a
 * key derived from JWT_SECRET (utils/secretBox.ts) and never returned, and the WhatsApp OTP template id. When nothing is
 * saved here the server's FAST2SMS_API_KEY / FAST2SMS_OTP_ID are used. Kept out of the Restaurant document and out of
 * backups, like the payment keys, so a backup file never holds the secret.
 */
export interface ISmsConfig {
  _id: Types.ObjectId;
  restaurantId: Types.ObjectId;
  apiKeyEnc: string;
  /** The last 4 characters of the key, so the owner can tell which key is saved. */
  keyLast4: string;
  otpId: string;
  /** The owner's sending limits (missing values use the defaults in modules/otp/otp.limits.ts). */
  limits?: Partial<{
    codeWaitSeconds: number;
    codesPerHour: number;
    restaurantPerHour: number;
    testWaitSeconds: number;
    testsPerHour: number;
  }>;
  updatedById?: Types.ObjectId;
  updatedByName?: string;
  createdAt: Date;
  updatedAt: Date;
}

const smsConfigSchema = new Schema<ISmsConfig>(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: "Restaurant", required: true, unique: true },
    apiKeyEnc: { type: String, default: "" },
    keyLast4: { type: String, default: "" },
    otpId: { type: String, default: "", trim: true },
    limits: {
      codeWaitSeconds: Number,
      codesPerHour: Number,
      restaurantPerHour: Number,
      testWaitSeconds: Number,
      testsPerHour: Number,
    },
    updatedById: { type: Schema.Types.ObjectId },
    updatedByName: { type: String },
  },
  { timestamps: true }
);

export default model<ISmsConfig>("SmsConfig", smsConfigSchema);
