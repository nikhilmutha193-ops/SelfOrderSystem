import { model, Schema, Types } from "mongoose";

export const INSTAGRAM_FEED_STATUS = ["never", "ok", "failed"] as const;
export type InstagramFeedStatus = (typeof INSTAGRAM_FEED_STATUS)[number];

/** Which Instagram page's reels the landing page picks up by itself (one per restaurant), and how the last fetch went. */
export interface IInstagramFeed {
  _id: Types.ObjectId;
  restaurantId: Types.ObjectId;
  enabled: boolean;
  /** The page link as saved: https://www.instagram.com/<username>/ */
  pageUrl: string;
  username: string;
  /** How many of the newest reels (that are not hidden) the landing page shows. */
  maxItems: number;
  /** Read the reels through SerpApi (when no access token is connected) instead of Instagram's own page. */
  useSerpApi: boolean;
  lastAttemptAt: Date | null;
  lastFetchedAt: Date | null;
  lastStatus: InstagramFeedStatus;
  lastError: string;
  createdAt: Date;
  updatedAt: Date;
}

const feedSchema = new Schema<IInstagramFeed>(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: "Restaurant", required: true, unique: true },
    enabled: { type: Boolean, default: false },
    pageUrl: { type: String, default: "", trim: true },
    username: { type: String, default: "", trim: true },
    maxItems: { type: Number, default: 6, min: 1, max: 12 },
    useSerpApi: { type: Boolean, default: false },
    lastAttemptAt: { type: Date, default: null },
    lastFetchedAt: { type: Date, default: null },
    lastStatus: { type: String, enum: INSTAGRAM_FEED_STATUS, default: "never" },
    lastError: { type: String, default: "" },
  },
  { timestamps: true }
);

export default model<IInstagramFeed>("InstagramFeed", feedSchema);
