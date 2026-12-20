import { model, Schema, Types } from "mongoose";

/**
 * The Instagram access token that lets the server read the restaurant's reels through Instagram's own API: encrypted with
 * a key derived from JWT_SECRET (utils/secretBox.ts), never returned by the API, and kept out of the Restaurant document
 * and out of backups like the payment and Google keys. After a restore the owner pastes the token again.
 */
export interface IInstagramConnection {
  _id: Types.ObjectId;
  restaurantId: Types.ObjectId;
  tokenEnc: string;
  /** The account the token belongs to, as Instagram told us when it was saved. */
  username: string;
  accountType: string;
  /** When the token was saved or last renewed; the server renews it about every 30 days (it lasts 60). */
  tokenRefreshedAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

const connectionSchema = new Schema<IInstagramConnection>(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: "Restaurant", required: true, unique: true },
    tokenEnc: { type: String, required: true },
    username: { type: String, default: "" },
    accountType: { type: String, default: "" },
    tokenRefreshedAt: { type: Date, default: () => new Date() },
  },
  { timestamps: true }
);

export default model<IInstagramConnection>("InstagramConnection", connectionSchema);
