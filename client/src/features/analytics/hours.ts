import type { HourRange } from "../../lib/types";

/** "9 am", "12 pm", "12 am" (midnight) for an hour 0-24. */
export function hourLabel(hour: number): string {
  const h = hour % 24;
  const suffix = h < 12 ? "am" : "pm";
  const twelve = h % 12 === 0 ? 12 : h % 12;
  return `${twelve} ${suffix}`;
}

/** "1 pm - 2 pm": the hour a row of the hourly report stands for. */
export function hourSlotLabel(hour: number): string {
  return `${hourLabel(hour)} - ${hourLabel(hour + 1)}`;
}

/** "12 pm to 4 pm", "10 pm to 2 am (past midnight)" or "the whole day". */
export function hourRangeText(range: HourRange | null): string {
  if (!range) return "the whole day";
  const wraps = range.toHour <= range.fromHour;
  return `${hourLabel(range.fromHour)} to ${hourLabel(range.toHour)}${wraps ? " (past midnight)" : ""}`;
}

/** Quick picks for the time-of-day filter. */
export const HOUR_PRESETS: { label: string; range: HourRange | null }[] = [
  { label: "All day", range: null },
  { label: "Breakfast", range: { fromHour: 6, toHour: 11 } },
  { label: "Lunch", range: { fromHour: 11, toHour: 16 } },
  { label: "Evening snacks", range: { fromHour: 16, toHour: 19 } },
  { label: "Dinner", range: { fromHour: 19, toHour: 24 } },
  { label: "Late night", range: { fromHour: 22, toHour: 4 } },
];

export const sameRange = (a: HourRange | null, b: HourRange | null) =>
  a === b || (!!a && !!b && a.fromHour === b.fromHour && a.toHour === b.toHour);
