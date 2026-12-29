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
  /** How many of the newest photo posts (that are not hidden) the landing page's "Latest posts" shows. */
  postsMaxItems: number;
  /** Read the reels through SerpApi (when no access token is connected) instead of Instagram's own page. */
  useSerpApi: boolean;
  /** The page's details as last fetched (the profile card in the reels section). */
  profile: {
    name: string;
    biography: string;
    posts: number | null;
    followers: number | null;
    following: number | null;
    /** Our own copy of the profile picture (Instagram's links expire); its file name, to remove it later. */
    pictureUrl: string;
    pictureName: string;
    fetchedAt: Date | null;
  };
  /** What the owner typed in place of the fetched details ("" / null = use the fetched one). */
  profileOverride: {
    name: string;
    biography: string;
    posts: number | null;
    followers: number | null;
    following: number | null;
  };
  /** Show the posts / followers / following counts, and the bio, on the profile card. */
  showCounts: boolean;
  showBio: boolean;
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
    postsMaxItems: { type: Number, default: 5, min: 1, max: 12 },
    useSerpApi: { type: Boolean, default: false },
    profile: {
      name: { type: String, default: "" },
      biography: { type: String, default: "" },
      posts: { type: Number, default: null },
      followers: { type: Number, default: null },
      following: { type: Number, default: null },
      pictureUrl: { type: String, default: "" },
      pictureName: { type: String, default: "" },
      fetchedAt: { type: Date, default: null },
    },
    profileOverride: {
      name: { type: String, default: "" },
      biography: { type: String, default: "" },
      posts: { type: Number, default: null },
      followers: { type: Number, default: null },
      following: { type: Number, default: null },
    },
    showCounts: { type: Boolean, default: true },
    showBio: { type: Boolean, default: true },
    lastAttemptAt: { type: Date, default: null },
    lastFetchedAt: { type: Date, default: null },
    lastStatus: { type: String, enum: INSTAGRAM_FEED_STATUS, default: "never" },
    lastError: { type: String, default: "" },
  },
  { timestamps: true }
);

export default model<IInstagramFeed>("InstagramFeed", feedSchema);
