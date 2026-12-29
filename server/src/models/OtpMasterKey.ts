import { model, Schema, Types } from "mongoose";

/**
 * The restaurant's master sign-in key: the owner's bypass for the second sign-in step. By default it works at any time
 * (typed in place of the code); `onlyWhenTextFails` limits it to the moments a login's text message could not be sent.
 * Only the owner makes it. Only a keyed hash is kept (the key is shown once, when it is made), and making a new one
 * replaces this one. It is deliberately not in backups: a restored backup must not bring an old key back.
 */
export interface IOtpMasterKey {
  _id: Types.ObjectId;
  restaurantId: Types.ObjectId;
  keyHash: string;
  /** The last four characters, so the owner can tell which key is current (`...NPQR`). */
  hint: string;
  /** False (default): the key passes the second step at any time. True: only for a login whose text just failed. */
  onlyWhenTextFails: boolean;
  createdById: Types.ObjectId;
  createdByName: string;
  lastUsedAt?: Date | null;
  lastUsedByName?: string;
  useCount: number;
  createdAt: Date;
  updatedAt: Date;
}

const otpMasterKeySchema = new Schema<IOtpMasterKey>(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: "Restaurant", required: true },
    keyHash: { type: String, required: true },
    hint: { type: String, required: true },
    onlyWhenTextFails: { type: Boolean, default: false },
    createdById: { type: Schema.Types.ObjectId, ref: "Admin", required: true },
    createdByName: { type: String, required: true },
    lastUsedAt: { type: Date, default: null },
    lastUsedByName: { type: String, default: "" },
    useCount: { type: Number, default: 0 },
  },
  { timestamps: true }
);

// One master key per restaurant.
otpMasterKeySchema.index({ restaurantId: 1 }, { unique: true });

export default model<IOtpMasterKey>("OtpMasterKey", otpMasterKeySchema);
