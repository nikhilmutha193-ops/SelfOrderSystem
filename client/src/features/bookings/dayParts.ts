import type { BookingAvailabilitySlot } from "../../lib/types";

/**
 * The booking times grouped by the sun: Sunrise, Afternoon, Sunset, Night and Late night. Display only: the slots and
 * the rules come from the server as before. A slot belongs to the part of the day its start time falls in; anything
 * from 11 pm to 6 am is Late night.
 */
export type DayPartKey = "sunrise" | "afternoon" | "sunset" | "night" | "late";

export interface DayPart {
  key: DayPartKey;
  label: string;
  /** "6 AM – 12 PM" */
  range: string;
  /** Start and end in minutes after midnight; Late night wraps past midnight. */
  from: number;
  to: number;
}

export const DAY_PARTS: DayPart[] = [
  { key: "sunrise", label: "Sunrise", range: "6 AM – 12 PM", from: 6 * 60, to: 12 * 60 },
  { key: "afternoon", label: "Afternoon", range: "12 PM – 4 PM", from: 12 * 60, to: 16 * 60 },
  { key: "sunset", label: "Sunset", range: "4 PM – 7 PM", from: 16 * 60, to: 19 * 60 },
  { key: "night", label: "Night", range: "7 PM – 11 PM", from: 19 * 60, to: 23 * 60 },
  { key: "late", label: "Late night", range: "11 PM – 6 AM", from: 23 * 60, to: 6 * 60 },
];

export function dayPartOf(hhmm: string): DayPart {
  const [h, m] = hhmm.split(":").map(Number);
  const mins = (h || 0) * 60 + (m || 0);
  return (
    DAY_PARTS.find((p) => (p.from < p.to ? mins >= p.from && mins < p.to : mins >= p.from || mins < p.to)) ??
    DAY_PARTS[DAY_PARTS.length - 1]
  );
}

export interface SlotGroup<S> {
  part: DayPart;
  slots: S[];
  /** Slots that can still be booked. */
  free: number;
}

/** The slots under their part of the day, in day order (Sunrise first); a part with no slots is left out. */
export function groupByDayPart<S extends Pick<BookingAvailabilitySlot, "slotStart"> & { available?: boolean }>(
  slots: S[]
): SlotGroup<S>[] {
  const groups = new Map<DayPartKey, S[]>();
  for (const s of slots) {
    const key = dayPartOf(s.slotStart).key;
    groups.set(key, [...(groups.get(key) ?? []), s]);
  }
  return DAY_PARTS.filter((p) => groups.has(p.key)).map((part) => {
    const list = groups.get(part.key)!;
    return { part, slots: list, free: list.filter((s) => s.available !== false).length };
  });
}
