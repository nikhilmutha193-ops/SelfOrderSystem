/** Hours between two HH:mm times; a check-out earlier than the check-in means the next day. Null unless both are set. */
export function workedHours(checkIn?: string | null, checkOut?: string | null): number | null {
  if (!checkIn || !checkOut) return null;
  const [h1, m1] = checkIn.split(":").map(Number);
  const [h2, m2] = checkOut.split(":").map(Number);
  let minutes = h2 * 60 + m2 - (h1 * 60 + m1);
  if (minutes < 0) minutes += 24 * 60;
  return Math.round((minutes / 60) * 100) / 100;
}

export const workedLabel = (checkIn?: string | null, checkOut?: string | null) => {
  const h = workedHours(checkIn, checkOut);
  return h === null ? "" : `${h} h`;
};

/** Mirrors the server: hours worked beyond the duty hours (half of them for a half day), 0 for other statuses. */
export function overtimeFromTimes(status: string, checkIn: string, checkOut: string, dutyHours: number): number {
  const worked = workedHours(checkIn, checkOut);
  const duty = status === "full" ? dutyHours : status === "half" ? dutyHours / 2 : null;
  if (worked === null || duty === null) return 0;
  return Math.max(0, Math.round((worked - duty) * 100) / 100);
}

export interface DayRules {
  dutyHours: number;
  fullDayHours?: number;
  halfDayHours?: number;
}

/** Mirrors the server: the hours that make a full and a half day (0 or unset = the duty hours and half of them). */
export function dayThresholds(r: DayRules) {
  const full = r.fullDayHours && r.fullDayHours > 0 ? r.fullDayHours : r.dutyHours;
  const half = r.halfDayHours && r.halfDayHours > 0 ? r.halfDayHours : full / 2;
  return { full, half: Math.min(half, full) };
}

export function statusFromHours(worked: number, r: DayRules): "full" | "half" | "absent" {
  const t = dayThresholds(r);
  return worked >= t.full ? "full" : worked >= t.half ? "half" : "absent";
}
