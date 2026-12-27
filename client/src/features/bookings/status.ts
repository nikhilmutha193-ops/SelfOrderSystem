import type { BadgeTone } from "../../shared/ui/ui";
import type { BrowsedBooking } from "../../lib/types";

type Outcome = BrowsedBooking["outcome"];

export const STATUS_TONE: Record<Outcome, BadgeTone> = {
  pending: "amber",
  confirmed: "blue",
  seated: "green",
  cancelled: "gray",
  no_show: "red",
  not_seated: "red",
};

export const STATUS_LABEL: Record<Outcome, string> = {
  pending: "Pending",
  confirmed: "Confirmed",
  seated: "Seated",
  cancelled: "Cancelled",
  no_show: "No-show",
  not_seated: "Not seated",
};

/** "Today", "Tomorrow" or "" for any other day (the caller shows the date). */
export function dayWord(date: string, today: string): string {
  if (date === today) return "Today";
  const [y, m, d] = today.split("-").map(Number);
  const tomorrow = new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
  return date === tomorrow ? "Tomorrow" : "";
}

/** Where a booking came from, from who made it. */
export function sourceLabel(createdByName: string | undefined): string {
  if (!createdByName) return "Staff";
  if (/website/i.test(createdByName)) return "Website";
  if (/table/i.test(createdByName)) return "Table sign-in";
  return `Staff (${createdByName})`;
}
