/**
 * An outlet's opening hours (Admin → Landing page → Outlets): everyday times, optional different weekend (Saturday and
 * Sunday) times, and closed days. Times are "HH:mm" in the restaurant's timezone; a closing time earlier than the
 * opening time runs past midnight.
 */
export interface OpeningHours {
  daysLabel?: string;
  openTime?: string;
  closeTime?: string;
  weekendDifferent?: boolean;
  weekendOpenTime?: string;
  weekendCloseTime?: string;
  /** 0 = Sunday ... 6 = Saturday. */
  closedDays?: number[];
}

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

const minutes = (hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
};

/** "14:00" -> "2:00 pm". */
export function formatTime(hhmm: string): string {
  const [h, m] = hhmm.split(":").map(Number);
  const suffix = h < 12 ? "am" : "pm";
  return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${suffix}`;
}

export const hasTimes = (o: OpeningHours) => !!(o.openTime && o.closeTime);

/** The times of one weekday, or null when closed that day. */
function timesOn(o: OpeningHours, day: number): { open: string; close: string } | null {
  if (!hasTimes(o) || (o.closedDays ?? []).includes(day)) return null;
  const weekend = day === 0 || day === 6;
  if (weekend && o.weekendDifferent && o.weekendOpenTime && o.weekendCloseTime) {
    return { open: o.weekendOpenTime, close: o.weekendCloseTime };
  }
  return { open: o.openTime!, close: o.closeTime! };
}

/** The weekday (0-6) and minutes past midnight now, in the restaurant's timezone. */
function nowIn(timeZone: string, now: Date): { day: number; mins: number } {
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = new Intl.DateTimeFormat("en-US", { timeZone, weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(now);
  } catch {
    parts = new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Kolkata", weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(now);
  }
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  const day = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(get("weekday"));
  return { day, mins: Number(get("hour")) * 60 + Number(get("minute")) };
}

export interface OpenState {
  text: string;
  tone: "open" | "soon" | "closed";
}

/** "Open now", "Closes soon at 9:30 pm", "Opens today at 2:00 pm", "Opens tomorrow at ...", "Closed today, opens Tuesday at ...". */
export function openState(o: OpeningHours, timeZone: string, now = new Date()): OpenState | null {
  if (!hasTimes(o)) return null;
  const { day, mins } = nowIn(timeZone, now);
  const closingIn = (close: string) => {
    const left = (minutes(close) - mins + 1440) % 1440;
    return left <= 30
      ? { text: `Closes soon, at ${formatTime(close)}`, tone: "soon" as const }
      : { text: "Open now", tone: "open" as const };
  };
  // Still open from last night (hours past midnight)?
  const yesterday = timesOn(o, (day + 6) % 7);
  if (yesterday && minutes(yesterday.close) < minutes(yesterday.open) && mins < minutes(yesterday.close)) {
    return closingIn(yesterday.close);
  }
  const today = timesOn(o, day);
  if (today) {
    const open = minutes(today.open);
    const close = minutes(today.close);
    const isOpen = close > open ? mins >= open && mins < close : mins >= open;
    if (isOpen) return closingIn(today.close);
    if (mins < open) return { text: `Opens today at ${formatTime(today.open)}`, tone: "closed" };
  }
  for (let k = 1; k <= 7; k++) {
    const next = timesOn(o, (day + k) % 7);
    if (!next) continue;
    const when = k === 1 ? "tomorrow" : DAYS[(day + k) % 7];
    return { text: `${today ? "" : "Closed today. "}Opens ${when} at ${formatTime(next.open)}`, tone: "closed" };
  }
  return null;
}

/** The open days among `days` (0-6), in a week that starts on Monday: "Tuesday to Friday", or "Mon, Wed, Fri" spelled out. */
function dayRange(days: number[], closed: number[]): string {
  const order = [1, 2, 3, 4, 5, 6, 0].filter((d) => days.includes(d) && !closed.includes(d));
  if (!order.length) return "";
  if (order.length === 1) return DAYS[order[0]];
  const week = [1, 2, 3, 4, 5, 6, 0];
  const contiguous = order.every((d, i) => i === 0 || week.indexOf(d) === week.indexOf(order[i - 1]) + 1);
  return contiguous ? `${DAYS[order[0]]} to ${DAYS[order[order.length - 1]]}` : order.map((d) => DAYS[d]).join(", ");
}

/** The lines under "Opening hours": [days, hours] pairs, then a closed-days note. */
export function hoursLines(o: OpeningHours): { rows: [string, string][]; closed: string } {
  if (!hasTimes(o)) return { rows: [], closed: "" };
  const range = (open: string, close: string) => `${formatTime(open)} to ${formatTime(close)}`;
  const closedDays = o.closedDays ?? [];
  const closed = closedDays.length ? `Closed on ${closedDays.map((d) => DAYS[d]).join(", ")}` : "";
  if (o.weekendDifferent && o.weekendOpenTime && o.weekendCloseTime) {
    return {
      rows: [
        [o.daysLabel || dayRange([1, 2, 3, 4, 5], closedDays), range(o.openTime!, o.closeTime!)],
        [dayRange([6, 0], closedDays).replace(" to ", " & "), range(o.weekendOpenTime, o.weekendCloseTime)],
      ].filter(([days]) => days) as [string, string][],
      closed,
    };
  }
  const days = closedDays.length ? dayRange([0, 1, 2, 3, 4, 5, 6], closedDays) : "Everyday";
  return { rows: [[o.daysLabel || days, range(o.openTime!, o.closeTime!)]], closed };
}
