import { model, Schema, Types } from "mongoose";

/** A popup ad/offer poster shown over the landing page. Several can be live at once: the landing page shows one per
 *  visit and takes turns (by sortOrder), each one only as often as its showFrequency allows and only between its
 *  startAt and endAt (see landing.controller.ts and client features/landing/site/offerPick.ts). */
export const BANNER_FREQUENCIES = ["always", "session", "daily"] as const;
export type BannerFrequency = (typeof BANNER_FREQUENCIES)[number];

export interface IPromoBanner {
  _id: Types.ObjectId;
  restaurantId: Types.ObjectId;
  title?: string;
  desktopImageUrl: string;
  /** Falls back to desktopImageUrl on the public page if left blank. */
  mobileImageUrl?: string;
  linkUrl?: string;
  sortOrder: number;
  isActive: boolean;
  /** always: every time the landing page opens; session: once per visit (browser tab); daily: once a day per device. */
  showFrequency: BannerFrequency;
  /** Shown only from startAt (null: already started) until endAt (null: until switched off). */
  startAt?: Date | null;
  endAt?: Date | null;
  /** Seconds to wait after the page loads before it pops up (0 to 30). */
  delaySeconds: number;
  createdAt: Date;
  updatedAt: Date;
}

const promoBannerSchema = new Schema<IPromoBanner>(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: "Restaurant", required: true, index: true },
    title: { type: String, default: "" },
    desktopImageUrl: { type: String, required: true },
    mobileImageUrl: { type: String, default: "" },
    linkUrl: { type: String, default: "" },
    sortOrder: { type: Number, default: 0 },
    isActive: { type: Boolean, default: true },
    // "daily" is what every banner did before this setting existed (closed = not again until tomorrow).
    showFrequency: { type: String, enum: BANNER_FREQUENCIES, default: "daily" },
    startAt: { type: Date, default: null },
    endAt: { type: Date, default: null },
    delaySeconds: { type: Number, default: 0, min: 0, max: 30 },
  },
  { timestamps: true }
);

export default model<IPromoBanner>("PromoBanner", promoBannerSchema);
