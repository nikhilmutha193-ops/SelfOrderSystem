import SmsConfig from "../../models/SmsConfig";
import { describeError, logger } from "../../utils/logger";
import type { SendLimits } from "../../utils/otp";

/** The sending limits the owner sets (Restaurant Settings → Text messages → Sending limits). */
export interface SmsLimits {
  /** Seconds between two codes sent to one login. */
  codeWaitSeconds: number;
  /** Codes sent to one login in an hour. */
  codesPerHour: number;
  /** Text messages in an hour for the whole restaurant, codes and test messages together. */
  restaurantPerHour: number;
  /** Seconds between two test messages. */
  testWaitSeconds: number;
  /** Test messages in an hour. */
  testsPerHour: number;
}

export const DEFAULT_SMS_LIMITS: SmsLimits = {
  codeWaitSeconds: 30,
  codesPerHour: 5,
  restaurantPerHour: 60,
  testWaitSeconds: 10,
  testsPerHour: 20,
};

/** What each limit may be set to: low enough to keep a stuck button from emptying the wallet, high enough to be useful. */
export const SMS_LIMIT_RANGES: Record<keyof SmsLimits, { min: number; max: number }> = {
  codeWaitSeconds: { min: 10, max: 600 },
  codesPerHour: { min: 1, max: 50 },
  restaurantPerHour: { min: 10, max: 2000 },
  testWaitSeconds: { min: 5, max: 300 },
  testsPerHour: { min: 1, max: 100 },
};

const CACHE_MS = 15_000;
const cache = new Map<string, { at: number; limits: SmsLimits }>();

export function clearSmsLimitsCache(): void {
  cache.clear();
}

/** The limits in force for a restaurant: the saved ones (each within its range), else the defaults. Cached 15 s. */
export async function smsLimitsFor(restaurantId: string): Promise<SmsLimits> {
  const hit = cache.get(restaurantId);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.limits;
  let saved: Partial<SmsLimits> = {};
  try {
    saved = ((await SmsConfig.findOne({ restaurantId }).select("limits").lean())?.limits ?? {}) as Partial<SmsLimits>;
  } catch (err) {
    logger.error("otp: reading the sending limits failed", describeError(err));
  }
  const limits = { ...DEFAULT_SMS_LIMITS };
  for (const key of Object.keys(DEFAULT_SMS_LIMITS) as (keyof SmsLimits)[]) {
    const value = saved[key];
    const range = SMS_LIMIT_RANGES[key];
    if (typeof value === "number" && Number.isInteger(value) && value >= range.min && value <= range.max) limits[key] = value;
  }
  cache.set(restaurantId, { at: Date.now(), limits });
  return limits;
}

export const codeSendLimits = (l: SmsLimits): SendLimits => ({
  cooldownSeconds: l.codeWaitSeconds,
  perLoginPerHour: l.codesPerHour,
  perRestaurantPerHour: l.restaurantPerHour,
});

export const testSendLimits = (l: SmsLimits): SendLimits => ({
  cooldownSeconds: l.testWaitSeconds,
  perLoginPerHour: l.testsPerHour,
  perRestaurantPerHour: l.restaurantPerHour,
});
