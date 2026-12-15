import { todayIst } from "../../lib/istDate";

/** The longest period the reports accept (matches the server). */
export const MAX_RANGE_DAYS = 366;

/** Adds days to a "YYYY-MM-DD" date. Plain calendar arithmetic, no timezone involved. */
export function addDays(date: string, days: number): string {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/** Days from `from` to `to`, both counted (0 when either is not a date). */
export function countDays(from: string, to: string): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) return 0;
  const [fy, fm, fd] = from.split("-").map(Number);
  const [ty, tm, td] = to.split("-").map(Number);
  return Math.round((Date.UTC(ty, tm - 1, td) - Date.UTC(fy, fm - 1, fd)) / 86_400_000) + 1;
}

/** Why a from/to pair cannot be reported on, or null when it can. */
export function periodProblem(from: string, to: string): string | null {
  if (!from || !to) return "Choose both a start date and an end date.";
  if (from > to) return "The start date must not be after the end date.";
  if (countDays(from, to) > MAX_RANGE_DAYS) return `Choose at most ${MAX_RANGE_DAYS} days at a time.`;
  return null;
}

export interface PeriodPreset {
  label: string;
  from: string;
  to: string;
}

/** Quick periods, counted from today in IST. */
export function periodPresets(): PeriodPreset[] {
  const today = todayIst();
  const [y, m] = today.split("-").map(Number);
  const monthStart = `${y}-${String(m).padStart(2, "0")}-01`;
  const lastMonthEnd = addDays(monthStart, -1);
  return [
    { label: "Today", from: today, to: today },
    { label: "Yesterday", from: addDays(today, -1), to: addDays(today, -1) },
    { label: "Last 7 days", from: addDays(today, -6), to: today },
    { label: "Last 14 days", from: addDays(today, -13), to: today },
    { label: "Last 30 days", from: addDays(today, -29), to: today },
    { label: "Last 90 days", from: addDays(today, -89), to: today },
    { label: "This month", from: monthStart, to: today },
    { label: "Last month", from: `${lastMonthEnd.slice(0, 8)}01`, to: lastMonthEnd },
  ];
}

/** "Mon, 15 Dec 2026" for a "YYYY-MM-DD" date. */
export function formatDay(date: string, withWeekday = true): string {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-IN", {
    timeZone: "UTC",
    ...(withWeekday ? { weekday: "short" as const } : {}),
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

/** "15 Dec 2026" for one day, "1 Dec 2026 to 15 Dec 2026" for a range. */
export function formatPeriod(from: string, to: string): string {
  return from === to ? formatDay(from, false) : `${formatDay(from, false)} to ${formatDay(to, false)}`;
}
