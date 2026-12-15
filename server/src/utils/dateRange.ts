import { businessDateLabel, getBusinessDayRangeForDate } from "./businessDay";
import { HttpError } from "./httpError";

/** The longest range a report may cover, in days. */
export const MAX_RANGE_DAYS = 366;

export interface ReportPeriod {
  /** Orders from here (inclusive)... */
  start: Date;
  /** ...up to here (exclusive); null means "until now" (the rolling `days` period). */
  end: Date | null;
  /** First and last business date, "YYYY-MM-DD". */
  from: string;
  to: string;
  /** Every business date from `from` to `to`, so a day series has no gaps. */
  dates: string[];
}

/** Adds days to a "YYYY-MM-DD" date (calendar arithmetic, no timezone involved). */
export function addDays(date: string, days: number): string {
  const [year, month, day] = date.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}

function isRealDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  return addDays(value, 0) === value;
}

/** Whole days from `from` to `to`, both counted. */
function daysBetween(from: string, to: string): number {
  const [fy, fm, fd] = from.split("-").map(Number);
  const [ty, tm, td] = to.split("-").map(Number);
  return Math.round((Date.UTC(ty, tm - 1, td) - Date.UTC(fy, fm - 1, fd)) / 86_400_000) + 1;
}

/**
 * The period a report covers: a date range (`from` and `to`, business dates in the restaurant's timezone and day
 * end, both days included) or, without one, the last `days` days up to now.
 */
export function resolvePeriod(
  query: { days?: number; from?: string; to?: string },
  restaurant: { dayEndTime?: string; timezone?: string } | null | undefined,
  defaultDays = 14
): ReportPeriod {
  const dayEnd = restaurant?.dayEndTime;
  const zone = restaurant?.timezone;

  if (query.from || query.to) {
    const { from, to } = query;
    if (!from || !to) throw new HttpError(400, "Choose both a start date and an end date");
    if (!isRealDate(from) || !isRealDate(to)) throw new HttpError(400, "Dates must look like 2026-12-31");
    if (from > to) throw new HttpError(400, "The start date must not be after the end date");
    const count = daysBetween(from, to);
    if (count > MAX_RANGE_DAYS) throw new HttpError(400, `Choose at most ${MAX_RANGE_DAYS} days at a time`);
    return {
      start: getBusinessDayRangeForDate(from, dayEnd, zone).start,
      end: getBusinessDayRangeForDate(to, dayEnd, zone).end,
      from,
      to,
      dates: Array.from({ length: count }, (_, i) => addDays(from, i)),
    };
  }

  const days = Math.min(MAX_RANGE_DAYS, Math.max(1, Math.floor(query.days ?? defaultDays) || defaultDays));
  const now = new Date();
  const to = businessDateLabel(now, dayEnd, zone);
  const from = addDays(to, -(days - 1));
  return {
    start: new Date(now.getTime() - days * 24 * 60 * 60 * 1000),
    end: null,
    from,
    to,
    dates: Array.from({ length: days }, (_, i) => addDays(from, i)),
  };
}

/** A mongo condition for a time field inside the period. */
export function withinPeriod(period: ReportPeriod): { $gte: Date; $lt?: Date } {
  return period.end ? { $gte: period.start, $lt: period.end } : { $gte: period.start };
}
