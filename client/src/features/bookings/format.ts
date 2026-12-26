import { formatIstTime } from "../../lib/istDate";

/** "7:30 PM" from "19:30". */
export function formatSlotLabel(hhmm: string): string {
  const [h, m] = hhmm.split(":").map(Number);
  const period = h >= 12 ? "PM" : "AM";
  const hour12 = h % 12 === 0 ? 12 : h % 12;
  return `${hour12}:${String(m).padStart(2, "0")} ${period}`;
}

/** What a guest's booking request was, for the "Request sent" message. */
export interface BookingDone {
  name: string;
  date: string;
  slot: string;
  phone: string;
}

export function formatDate(date: string) {
  // bookingDate is a plain "YYYY-MM-DD" IST calendar date with no time component - format it as
  // UTC midnight so the browser's own timezone can never shift which day is shown.
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString([], {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });
}

export function formatSlot(slotStart: string, slotEnd: string) {
  return `${formatIstTime(slotStart)} - ${formatIstTime(slotEnd)}`;
}

