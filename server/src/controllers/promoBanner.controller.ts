import { Request, Response } from "express";
import { Types } from "mongoose";

import { asyncHandler } from "../middleware/errorHandler";
import PromoBanner, { BANNER_FREQUENCIES, type BannerFrequency } from "../models/PromoBanner";
import { HttpError } from "../utils/httpError";

function validId(id: string) {
  if (!Types.ObjectId.isValid(id)) throw new HttpError(400, "Invalid id");
}

interface ScheduleFields {
  showFrequency?: BannerFrequency;
  startAt?: Date | null;
  endAt?: Date | null;
  delaySeconds?: number;
}

/** A date from the form: an ISO time, or empty/null to clear it. */
function dateField(value: unknown, label: string): Date | null | undefined {
  if (value === undefined) return undefined;
  if (value === null || value === "") return null;
  const date = new Date(String(value));
  if (Number.isNaN(date.getTime())) throw new HttpError(400, `The ${label} is not a valid date and time`);
  return date;
}

/** How often, when and after how long the offer pops up; only the fields that were sent. */
function scheduleFields(body: Record<string, unknown>): ScheduleFields {
  const out: ScheduleFields = {};
  if (body.showFrequency !== undefined) {
    if (!BANNER_FREQUENCIES.includes(body.showFrequency as BannerFrequency)) {
      throw new HttpError(400, "Choose how often the offer shows: every time, once per visit or once a day");
    }
    out.showFrequency = body.showFrequency as BannerFrequency;
  }
  const startAt = dateField(body.startAt, "start date");
  if (startAt !== undefined) out.startAt = startAt;
  const endAt = dateField(body.endAt, "end date");
  if (endAt !== undefined) out.endAt = endAt;
  if (body.delaySeconds !== undefined) {
    const delay = Number(body.delaySeconds);
    if (!Number.isInteger(delay) || delay < 0 || delay > 30) {
      throw new HttpError(400, "Wait before showing must be a whole number from 0 to 30 seconds");
    }
    out.delaySeconds = delay;
  }
  return out;
}

function assertWindow(startAt: Date | null | undefined, endAt: Date | null | undefined) {
  if (startAt && endAt && endAt.getTime() <= startAt.getTime()) {
    throw new HttpError(400, "The end date must be after the start date");
  }
}

export const listPromoBanners = asyncHandler(async (req: Request, res: Response) => {
  const banners = await PromoBanner.find({ restaurantId: req.restaurantId }).sort({ sortOrder: 1, createdAt: 1 });
  res.json(banners);
});

export const createPromoBanner = asyncHandler(async (req: Request, res: Response) => {
  const { title, desktopImageUrl, mobileImageUrl, linkUrl, sortOrder } = req.body as {
    title?: string;
    desktopImageUrl?: string;
    mobileImageUrl?: string;
    linkUrl?: string;
    sortOrder?: number;
  };
  if (!desktopImageUrl) throw new HttpError(400, "desktopImageUrl is required");
  const schedule = scheduleFields(req.body ?? {});
  assertWindow(schedule.startAt, schedule.endAt);

  const banner = await PromoBanner.create({
    ...schedule,
    restaurantId: req.restaurantId,
    title,
    desktopImageUrl,
    mobileImageUrl,
    linkUrl,
    sortOrder: sortOrder ?? 0,
    isActive: true,
  });
  res.status(201).json(banner);
});

export const updatePromoBanner = asyncHandler(async (req: Request, res: Response) => {
  validId(req.params.id);
  const { title, desktopImageUrl, mobileImageUrl, linkUrl, sortOrder } = req.body as {
    title?: string;
    desktopImageUrl?: string;
    mobileImageUrl?: string;
    linkUrl?: string;
    sortOrder?: number;
  };

  const schedule = scheduleFields(req.body ?? {});
  if (schedule.startAt !== undefined || schedule.endAt !== undefined) {
    const current = await PromoBanner.findOne({ _id: req.params.id, restaurantId: req.restaurantId }).select("startAt endAt");
    if (!current) throw new HttpError(404, "Banner not found");
    assertWindow(
      schedule.startAt !== undefined ? schedule.startAt : current.startAt,
      schedule.endAt !== undefined ? schedule.endAt : current.endAt
    );
  }

  const banner = await PromoBanner.findOneAndUpdate(
    { _id: req.params.id, restaurantId: req.restaurantId },
    {
      $set: {
        ...schedule,
        ...(title !== undefined && { title }),
        ...(desktopImageUrl !== undefined && { desktopImageUrl }),
        ...(mobileImageUrl !== undefined && { mobileImageUrl }),
        ...(linkUrl !== undefined && { linkUrl }),
        ...(sortOrder !== undefined && { sortOrder }),
      },
    },
    { new: true }
  );
  if (!banner) throw new HttpError(404, "Banner not found");
  res.json(banner);
});

export const setPromoBannerActive = asyncHandler(async (req: Request, res: Response) => {
  validId(req.params.id);
  const { isActive } = req.body as { isActive: boolean };
  const banner = await PromoBanner.findOneAndUpdate(
    { _id: req.params.id, restaurantId: req.restaurantId },
    { $set: { isActive: !!isActive } },
    { new: true }
  );
  if (!banner) throw new HttpError(404, "Banner not found");
  res.json(banner);
});

export const deletePromoBanner = asyncHandler(async (req: Request, res: Response) => {
  validId(req.params.id);
  const result = await PromoBanner.findOneAndDelete({ _id: req.params.id, restaurantId: req.restaurantId });
  if (!result) throw new HttpError(404, "Banner not found");
  res.status(204).send();
});
