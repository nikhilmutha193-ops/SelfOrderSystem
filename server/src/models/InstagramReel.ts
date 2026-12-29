import { model, Schema, Types } from "mongoose";

export const INSTAGRAM_MEDIA_KINDS = ["reel", "post"] as const;
export type InstagramMediaKind = (typeof INSTAGRAM_MEDIA_KINDS)[number];

/**
 * A reel or a photo post fetched from the restaurant's Instagram page. Each is stored once (by its shortcode) and can be
 * hidden by hand. Items saved before posts were fetched have no kind and count as reels.
 */
export interface IInstagramReel {
  _id: Types.ObjectId;
  restaurantId: Types.ObjectId;
  /** A reel (video) for the reels row, or a post (a photo, or an album's first picture) for "Latest posts". */
  kind: InstagramMediaKind;
  /** Instagram's own short id of the post, the part of its link after /reel/. */
  shortcode: string;
  permalink: string;
  caption: string;
  /** Our own copy of the thumbnail (Instagram's picture links stop working after a few days); empty if it could not be saved. */
  imageUrl: string;
  /** The file name the copy is saved under, so it can be removed with the reel. */
  imageName: string;
  postedAt: Date | null;
  hidden: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const reelSchema = new Schema<IInstagramReel>(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: "Restaurant", required: true, index: true },
    kind: { type: String, enum: INSTAGRAM_MEDIA_KINDS, default: "reel" },
    shortcode: { type: String, required: true },
    permalink: { type: String, required: true },
    caption: { type: String, default: "" },
    imageUrl: { type: String, default: "" },
    imageName: { type: String, default: "" },
    postedAt: { type: Date, default: null },
    hidden: { type: Boolean, default: false },
  },
  { timestamps: true }
);

reelSchema.index({ restaurantId: 1, shortcode: 1 }, { unique: true });
reelSchema.index({ restaurantId: 1, postedAt: -1 });

export default model<IInstagramReel>("InstagramReel", reelSchema);
