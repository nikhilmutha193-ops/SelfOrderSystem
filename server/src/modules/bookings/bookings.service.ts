import { Types } from "mongoose";

import { RequestContext } from "../../core/context";
import { emit } from "../../core/events";
import { IBookingSettings } from "../../models/Restaurant";
import { resolveZone, wallTimeToUtc } from "../../utils/businessDay";
import { HttpError } from "../../utils/httpError";
import { displayPhone, normalizePhone } from "../../utils/phone";
import { writeAudit } from "../../utils/audit";
import { BookingsRepository } from "./bookings.repository";
import { BookingSettingsInput, BrowseBookingsQuery, CreateBookingInput, PublicBookingInput } from "./bookings.schema";

const DEFAULT_SETTINGS: IBookingSettings = {
  enabled: false,
  openTime: "11:00",
  closeTime: "22:00",
  slotMinutes: 30,
  maxDaysAhead: 30,
  minNoticeMinutes: 60,
  maxPartySize: 10,
  showInPos: true,
};

/** The table maps show a confirmed booking as Reserved from this many minutes before its slot. */
export const RESERVED_LEAD_MINUTES = 30;

/** "YYYY-MM-DD" plus a number of days, on the calendar (no time zone involved). */
function addDays(date: string, days: number): string {
  const [y, m, d] = date.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + days));
  return t.toISOString().slice(0, 10);
}

function parseHHmm(value: string): number {
  const [h, m] = value.split(":").map(Number);
  return h * 60 + m;
}

function formatHHmm(minutes: number): string {
  const h = Math.floor(minutes / 60)
    .toString()
    .padStart(2, "0");
  const m = (minutes % 60).toString().padStart(2, "0");
  return `${h}:${m}`;
}

/** "YYYY-MM-DD" for "now" in the given timezone - the guest's actual calendar date, not the
 *  restaurant's business-day rollover (a booking for "7pm today" means the same thing to a
 *  guest regardless of how late the restaurant's orders roll over into the next business day). */
function calendarDateLabel(now: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

/** Minutes since local midnight, right now, in the given timezone. */
function nowMinutesIntoDay(now: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone, hour12: false, hour: "2-digit", minute: "2-digit" })
    .formatToParts(now)
    .reduce<Record<string, string>>((acc, p) => ({ ...acc, [p.type]: p.value }), {});
  return (Number(parts.hour) % 24) * 60 + Number(parts.minute);
}

async function settingsFor(repo: BookingsRepository) {
  const restaurant = await repo.findRestaurant();
  const settings: IBookingSettings = { ...DEFAULT_SETTINGS, ...(restaurant?.bookingSettings ?? {}) };
  const timezone = resolveZone(restaurant?.timezone);
  return { settings, timezone };
}

function slotStartsForDay(settings: IBookingSettings): number[] {
  const starts: number[] = [];
  const open = parseHHmm(settings.openTime);
  const close = parseHHmm(settings.closeTime);
  for (let start = open; start + settings.slotMinutes <= close; start += settings.slotMinutes) {
    starts.push(start);
  }
  return starts;
}

export async function getSettings(restaurantId: string) {
  const { settings } = await settingsFor(new BookingsRepository(restaurantId));
  return settings;
}

export async function saveSettings(ctx: RequestContext, input: BookingSettingsInput) {
  const repo = new BookingsRepository(ctx.restaurantId);
  // The advance-booking rules left out keep what was saved (or their defaults).
  const { settings: current } = await settingsFor(repo);
  const restaurant = await repo.updateBookingSettings({
    ...input,
    maxDaysAhead: input.maxDaysAhead ?? current.maxDaysAhead,
    minNoticeMinutes: input.minNoticeMinutes ?? current.minNoticeMinutes,
    maxPartySize: input.maxPartySize ?? current.maxPartySize,
    showInPos: input.showInPos ?? current.showInPos,
  });
  await writeAudit(ctx, "bookings.settings.save", `Updated table booking settings`);
  return restaurant?.bookingSettings ?? input;
}

export interface AvailabilitySlot {
  slotStart: string; // "HH:mm"
  slotEnd: string;
  available: boolean;
  remaining: number;
  /** Why it can't be booked: every table is taken, it is too soon (guests), it has passed, or the date is out of range. */
  reason: "full" | "too_soon" | "past" | "too_far" | null;
}

/**
 * Every slot of the day with whether it can be booked, so a guest sees taken times marked "Not available" instead of
 * missing. Guests (`guest`) also get the advance-booking rules: no date further ahead than `maxDaysAhead` and no slot
 * sooner than `minNoticeMinutes`; staff can book any slot that has not started.
 */
export async function getAvailability(restaurantId: string, date: string, guest = false): Promise<AvailabilitySlot[]> {
  const repo = new BookingsRepository(restaurantId);
  const { settings, timezone } = await settingsFor(repo);
  if (!settings.enabled) return [];

  const totalTables = await repo.countBookableTables();
  const now = new Date();
  const today = calendarDateLabel(now, timezone);
  const outOfRange = date < today || (guest && date > addDays(today, settings.maxDaysAhead));
  const currentMinutes = date === today ? nowMinutesIntoDay(now, timezone) : date < today ? 24 * 60 : -1;
  const notice = guest ? settings.minNoticeMinutes : 0;

  const [year, month, day] = date.split("-").map(Number);
  const slots: AvailabilitySlot[] = [];
  for (const startMinutes of slotStartsForDay(settings)) {
    const base = { slotStart: formatHHmm(startMinutes), slotEnd: formatHHmm(startMinutes + settings.slotMinutes) };
    if (outOfRange) {
      slots.push({ ...base, available: false, remaining: 0, reason: date < today ? "past" : "too_far" });
      continue;
    }
    if (startMinutes <= currentMinutes) {
      slots.push({ ...base, available: false, remaining: 0, reason: "past" });
      continue;
    }
    if (date === today && startMinutes < currentMinutes + notice) {
      slots.push({ ...base, available: false, remaining: 0, reason: "too_soon" });
      continue;
    }
    const slotStart = wallTimeToUtc(year, month, day, startMinutes, timezone);
    const slotEnd = wallTimeToUtc(year, month, day, startMinutes + settings.slotMinutes, timezone);
    const overlapping = await repo.findActiveOverlapping(slotStart, slotEnd);
    const remaining = Math.max(0, totalTables - overlapping.length);
    slots.push({ ...base, available: remaining > 0, remaining, reason: remaining > 0 ? null : "full" });
  }
  return slots;
}

function actorName(ctx: RequestContext) {
  return ctx.admin?.username;
}

async function buildBooking(
  restaurantId: string,
  input: CreateBookingInput,
  actor: { createdByAdminId?: Types.ObjectId; createdByName?: string },
  guest = false
) {
  const repo = new BookingsRepository(restaurantId);
  const { settings, timezone } = await settingsFor(repo);
  if (!settings.enabled) throw new HttpError(409, "Table booking isn't enabled for this restaurant");

  const phone = normalizePhone(input.phone);
  if (!phone) throw new HttpError(400, "Enter a valid contact number");

  const startMinutes = parseHHmm(input.slotStart);
  const validStarts = slotStartsForDay(settings);
  if (!validStarts.includes(startMinutes)) throw new HttpError(400, "That isn't a valid time slot");

  const today = calendarDateLabel(new Date(), timezone);
  if (input.bookingDate < today) throw new HttpError(400, "Choose a date that hasn't passed yet");
  if (input.bookingDate === today && startMinutes <= nowMinutesIntoDay(new Date(), timezone)) {
    throw new HttpError(409, "That time slot has already started - choose a later one");
  }
  // A guest booking online keeps to the advance-booking rules (Bookings → Settings); staff can book any free slot.
  if (guest) {
    if (input.bookingDate > addDays(today, settings.maxDaysAhead)) {
      throw new HttpError(400, `Tables can be booked up to ${settings.maxDaysAhead} day${settings.maxDaysAhead === 1 ? "" : "s"} ahead`);
    }
    if (input.bookingDate === today && startMinutes < nowMinutesIntoDay(new Date(), timezone) + settings.minNoticeMinutes) {
      throw new HttpError(409, `Please book at least ${noticeText(settings.minNoticeMinutes)} ahead - choose a later time`);
    }
    if (input.partySize > settings.maxPartySize) {
      throw new HttpError(400, `For more than ${settings.maxPartySize} guests, please call us to book`);
    }
  }

  const [year, month, day] = input.bookingDate.split("-").map(Number);
  const slotStart = wallTimeToUtc(year, month, day, startMinutes, timezone);
  const slotEnd = wallTimeToUtc(year, month, day, startMinutes + settings.slotMinutes, timezone);

  const [totalTables, overlapping] = await Promise.all([
    repo.countBookableTables(),
    repo.findActiveOverlapping(slotStart, slotEnd),
  ]);
  if (overlapping.length >= totalTables) {
    throw new HttpError(409, "No tables are available for that time slot");
  }

  return repo.create({
    customerName: input.customerName,
    phone,
    partySize: input.partySize,
    bookingDate: input.bookingDate,
    slotStart,
    slotEnd,
    status: "pending",
    notes: input.notes ?? "",
    ...actor,
  });
}

export async function createBooking(ctx: RequestContext, input: CreateBookingInput) {
  const booking = await buildBooking(ctx.restaurantId, input, {
    createdByAdminId: ctx.auth.id ? new Types.ObjectId(ctx.auth.id) : undefined,
    createdByName: actorName(ctx),
  });

  await writeAudit(
    ctx,
    "bookings.create",
    `Booked a table for ${input.customerName} (${input.partySize} guests) on ${input.bookingDate} at ${input.slotStart}`
  );
  return booking;
}

/**
 * Called from the public table sign-in page - a guest choosing "Reserve a table" has no admin
 * session, so this skips actor stamping and audit (that's for staff actions) and always lands
 * the booking as "pending" for staff to confirm.
 */
export async function createPublicBooking(restaurantId: string, input: PublicBookingInput) {
  const { source, ...booking } = input;
  const made = await buildBooking(
    restaurantId,
    booking,
    { createdByName: source === "website" ? "Guest (website)" : "Guest (table sign-in)" },
    true
  );
  // The guest is texted that the request arrived (Restaurant Settings → Text messages, "Booking request received").
  await emit("booking.requested", { restaurantId, bookingId: made._id.toString() });
  return made;
}

/** "1 hour", "90 minutes", "2 hours" for the minimum-notice message. */
function noticeText(minutes: number): string {
  if (minutes % 60 === 0 && minutes >= 60) return `${minutes / 60} hour${minutes === 60 ? "" : "s"}`;
  return `${minutes} minute${minutes === 1 ? "" : "s"}`;
}

export async function listBookings(ctx: RequestContext, date: string | undefined) {
  const repo = new BookingsRepository(ctx.restaurantId);
  const { timezone } = await settingsFor(repo);
  const targetDate = date ?? calendarDateLabel(new Date(), timezone);
  const [bookings, tables] = await Promise.all([repo.listForDate(targetDate), repo.listBookableTables()]);
  const tableCode = new Map(tables.map((t) => [t._id.toString(), t.code]));
  return {
    date: targetDate,
    bookings: bookings.map((b) => ({
      ...b,
      phoneDisplay: displayPhone(b.phone),
      tableCode: b.tableId ? (tableCode.get(b.tableId.toString()) ?? null) : null,
    })),
  };
}

export async function listTablesForBooking(ctx: RequestContext, id: string) {
  const repo = new BookingsRepository(ctx.restaurantId);
  const booking = await repo.findById(id);
  if (!booking) throw new HttpError(404, "Booking not found");
  return repo.listTablesForSlot(booking.slotStart, booking.slotEnd, booking._id.toString());
}

export async function confirmBooking(ctx: RequestContext, id: string, tableId: string) {
  const repo = new BookingsRepository(ctx.restaurantId);
  const booking = await repo.findById(id);
  if (!booking) throw new HttpError(404, "Booking not found");
  if (booking.status !== "pending" && booking.status !== "confirmed") {
    throw new HttpError(409, `This booking is ${booking.status.replace("_", " ")} and can't be confirmed`);
  }

  const table = await repo.findTable(tableId);
  if (!table) throw new HttpError(404, "Table not found");
  if (table.isGuest) throw new HttpError(400, "Guest/walk-in tables can't be reserved for a booking");

  const overlapping = await repo.findActiveOverlapping(booking.slotStart, booking.slotEnd, booking._id.toString());
  if (overlapping.some((b) => b.tableId?.toString() === tableId)) {
    throw new HttpError(409, `${table.code} already has another booking in this time slot`);
  }

  booking.tableId = table._id;
  booking.status = "confirmed";
  booking.confirmedAt = new Date();
  await booking.save();
  await writeAudit(ctx, "bookings.confirm", `Confirmed ${booking.customerName}'s booking on table ${table.code}`);
  await emit("booking.confirmed", { restaurantId: ctx.restaurantId, bookingId: booking._id.toString() });
  return booking;
}

export async function cancelBooking(ctx: RequestContext, id: string, reason: string) {
  const repo = new BookingsRepository(ctx.restaurantId);
  const booking = await repo.findById(id);
  if (!booking) throw new HttpError(404, "Booking not found");
  if (booking.status === "cancelled" || booking.status === "no_show") {
    throw new HttpError(409, "This booking is already closed out");
  }

  booking.status = "cancelled";
  booking.cancelledAt = new Date();
  booking.cancelReason = reason;
  await booking.save();
  const table = booking.tableId ? await repo.findTable(booking.tableId.toString()) : null;
  await writeAudit(
    ctx,
    "bookings.cancel",
    `Cancelled ${booking.customerName}'s booking${table ? ` (table ${table.code})` : ""} for ${booking.bookingDate}: ${reason}`
  );
  await emit("booking.cancelled", { restaurantId: ctx.restaurantId, bookingId: booking._id.toString(), status: "cancelled" });
  return booking;
}

export async function markSeated(ctx: RequestContext, id: string) {
  const repo = new BookingsRepository(ctx.restaurantId);
  const booking = await repo.findById(id);
  if (!booking) throw new HttpError(404, "Booking not found");
  if (booking.status !== "confirmed") throw new HttpError(409, "Only a confirmed booking can be marked as seated");

  booking.status = "seated";
  booking.seatedAt = new Date();
  await booking.save();
  await writeAudit(ctx, "bookings.seat", `Seated ${booking.customerName}'s party - table is free to self-order now`);
  return booking;
}

export async function markNoShow(ctx: RequestContext, id: string) {
  const repo = new BookingsRepository(ctx.restaurantId);
  const booking = await repo.findById(id);
  if (!booking) throw new HttpError(404, "Booking not found");
  if (booking.status !== "confirmed" && booking.status !== "pending") {
    throw new HttpError(409, "This booking is already closed out");
  }

  booking.status = "no_show";
  await booking.save();
  await writeAudit(ctx, "bookings.noShow", `Marked ${booking.customerName}'s booking as a no-show`);
  await emit("booking.cancelled", { restaurantId: ctx.restaurantId, bookingId: booking._id.toString(), status: "no_show" });
  return booking;
}

/**
 * Called from the (not-yet-migrated) table auth controller, outside any admin RequestContext -
 * a guest scanning a QR code has no admin session, so this takes the restaurant/table ids
 * directly rather than a ctx. Returns the confirmed booking currently holding this table, if
 * any, so a walk-in can't grab a table that's reserved for an imminent/current booking.
 */
export async function findActiveReservationForTable(restaurantId: string, tableId: string, at: Date = new Date()) {
  const repo = new BookingsRepository(restaurantId);
  return repo.findConfirmedBookingForTableAt(new Types.ObjectId(tableId), at);
}

export interface TableReservation {
  bookingId: string;
  customerName: string;
  phoneDisplay: string;
  partySize: number;
  slotStart: Date;
  slotEnd: Date;
  /** The slot has started (the table's QR/code sign-in is blocked until it is seated). */
  current: boolean;
}

/**
 * The confirmed bookings the table maps show as Reserved, by table id: from RESERVED_LEAD_MINUTES before the slot
 * until it ends, or until the booking is seated, cancelled or marked no-show (only confirmed ones count).
 */
export async function reservationsByTable(restaurantId: string, now: Date = new Date()): Promise<Map<string, TableReservation>> {
  const repo = new BookingsRepository(restaurantId);
  const bookings = await repo.findConfirmedAround(now, new Date(now.getTime() + RESERVED_LEAD_MINUTES * 60_000));
  const map = new Map<string, TableReservation>();
  for (const b of bookings) {
    const key = b.tableId!.toString();
    if (map.has(key)) continue; // the soonest one
    map.set(key, {
      bookingId: b._id.toString(),
      customerName: b.customerName,
      phoneDisplay: displayPhone(b.phone),
      partySize: b.partySize,
      slotStart: b.slotStart,
      slotEnd: b.slotEnd,
      current: b.slotStart.getTime() <= now.getTime(),
    });
  }
  return map;
}

/** How many days the POS Bookings list covers, today included. */
export const POS_BOOKING_DAYS = 7;

/**
 * The POS Bookings list: pending and confirmed bookings from today to `days - 1` days ahead, plus today's seated
 * ones, soonest first. Empty (with the switches) while table booking is off or Bookings → Settings hides it in the POS.
 */
export async function listForPos(ctx: RequestContext, days = POS_BOOKING_DAYS) {
  const repo = new BookingsRepository(ctx.restaurantId);
  const { settings, timezone } = await settingsFor(repo);
  const now = new Date();
  const today = calendarDateLabel(now, timezone);
  const shown = settings.enabled && settings.showInPos !== false;
  if (!shown) return { enabled: settings.enabled, showInPos: settings.showInPos !== false, today, bookings: [], todayCount: 0 };

  const [bookings, tables] = await Promise.all([repo.listBetween(today, addDays(today, days - 1)), repo.listBookableTables()]);
  const tableCode = new Map(tables.map((t) => [t._id.toString(), t.code]));
  const rows = bookings
    .filter((b) => b.status !== "seated" || b.bookingDate === today)
    .map((b) => ({
      _id: b._id.toString(),
      customerName: b.customerName,
      phone: b.phone,
      phoneDisplay: displayPhone(b.phone),
      partySize: b.partySize,
      bookingDate: b.bookingDate,
      slotStart: b.slotStart,
      slotEnd: b.slotEnd,
      status: b.status,
      notes: b.notes ?? "",
      createdByName: b.createdByName ?? "",
      tableId: b.tableId ? b.tableId.toString() : null,
      tableCode: b.tableId ? (tableCode.get(b.tableId.toString()) ?? null) : null,
      seatedAt: b.seatedAt ?? null,
      /** The slot has started and the guests are not seated yet. */
      late: b.status !== "seated" && b.slotStart.getTime() <= now.getTime(),
    }));
  // The header badge: today's bookings still to seat whose slot has not ended.
  const todayCount = rows.filter(
    (b) => b.bookingDate === today && b.status !== "seated" && b.slotEnd.getTime() > now.getTime()
  ).length;
  return { enabled: true, showInPos: true, today, bookings: rows, todayCount };
}

/**
 * Seats a booking from the POS: today's pending or confirmed booking goes to `tableId` (or the table it was booked
 * on), which must be a free, non-walk-in table that no other booking holds right now. Needs only Orders access, like
 * the rest of the POS; the POS then opens that table with the guest's name, mobile and party size filled in.
 */
export async function seatFromPos(ctx: RequestContext, id: string, tableId: string | undefined) {
  const repo = new BookingsRepository(ctx.restaurantId);
  const { settings, timezone } = await settingsFor(repo);
  if (!settings.enabled || settings.showInPos === false) {
    throw new HttpError(403, "Bookings are not shown in the POS (Bookings → Settings)");
  }
  const booking = await repo.findById(id);
  if (!booking) throw new HttpError(404, "Booking not found");
  if (booking.status !== "pending" && booking.status !== "confirmed") {
    throw new HttpError(409, `This booking is ${booking.status.replace("_", " ")} and can't be seated`);
  }
  const now = new Date();
  if (booking.bookingDate !== calendarDateLabel(now, timezone)) {
    throw new HttpError(409, "Only today's bookings can be seated");
  }
  const target = tableId ?? booking.tableId?.toString();
  if (!target) throw new HttpError(400, "Choose a table to seat the guests at");

  const table = await repo.findTable(target);
  if (!table) throw new HttpError(404, "Table not found");
  if (table.isGuest) throw new HttpError(400, "Walk-in tables can't be used for a booking");
  if (table.status !== "available") throw new HttpError(409, `Table ${table.code} is in use - choose a free table`);
  const holder = await repo.findConfirmedBookingForTableAt(table._id, now);
  if (holder && holder._id.toString() !== booking._id.toString()) {
    throw new HttpError(409, `Table ${table.code} is reserved for ${holder.customerName} right now - choose another table`);
  }

  booking.tableId = table._id;
  if (!booking.confirmedAt) booking.confirmedAt = now;
  booking.status = "seated";
  booking.seatedAt = now;
  await booking.save();
  await writeAudit(
    ctx,
    "bookings.seat",
    `Seated ${booking.customerName}'s party (${booking.partySize} guest${booking.partySize === 1 ? "" : "s"}) at table ${table.code} from the POS`
  );
  return {
    booking: { _id: booking._id.toString(), customerName: booking.customerName, status: booking.status },
    table: { _id: table._id.toString(), code: table.code },
    guest: { customerName: booking.customerName, customerPhone: booking.phone, members: booking.partySize },
  };
}

/**
 * The admin header's bookings icon: today's bookings still to seat whose time has not ended (`today`), whether one of
 * them is late (its time started), and requests waiting to be confirmed from today on (`pending`).
 */
export async function bookingSummary(ctx: RequestContext) {
  const repo = new BookingsRepository(ctx.restaurantId);
  const { settings, timezone } = await settingsFor(repo);
  if (!settings.enabled) return { enabled: false, today: 0, late: false, pending: 0 };
  const now = new Date();
  const today = calendarDateLabel(now, timezone);
  const [todays, pending] = await Promise.all([repo.listForDate(today), repo.countPendingFrom(today)]);
  const open = todays.filter(
    (b) => (b.status === "pending" || b.status === "confirmed") && b.slotEnd.getTime() > now.getTime()
  );
  return {
    enabled: true,
    today: open.length,
    late: open.some((b) => b.slotStart.getTime() <= now.getTime()),
    pending,
  };
}

const escapeRegex = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Still waiting to be confirmed, and its time has not ended. */
const requestFilter = (now: Date) => ({ status: "pending", slotEnd: { $gt: now } });
/** Pending or confirmed, and its time has not ended. */
const upcomingFilter = (now: Date) => ({ status: { $in: ["pending", "confirmed"] }, slotEnd: { $gt: now } });
/** Seated, cancelled or no-show, or pending/confirmed whose time ended without the guests being seated. */
const historyFilter = (now: Date) => ({
  $or: [{ status: { $in: ["seated", "cancelled", "no_show"] } }, { status: { $in: ["pending", "confirmed"] }, slotEnd: { $lte: now } }],
});

/**
 * The admin Bookings page's lists: every request still to be confirmed (oldest asked first), what is coming up (soonest
 * first), and the history (newest first, by date range, status and a name or mobile search). Every answer carries the
 * counts for the tabs.
 */
export async function browseBookings(ctx: RequestContext, query: BrowseBookingsQuery) {
  const repo = new BookingsRepository(ctx.restaurantId);
  const { timezone } = await settingsFor(repo);
  const now = new Date();
  const today = calendarDateLabel(now, timezone);

  const search: Record<string, unknown>[] = [];
  if (query.q) {
    const digits = query.q.replace(/\D/g, "");
    search.push({
      $or: [
        { customerName: { $regex: escapeRegex(query.q), $options: "i" } },
        ...(digits.length >= 3 ? [{ phone: { $regex: escapeRegex(digits) } }] : []),
      ],
    });
  }

  let filter: Record<string, unknown>;
  let sort: Record<string, 1 | -1>;
  let from: string | null = null;
  let to: string | null = null;
  if (query.view === "requests") {
    filter = { $and: [requestFilter(now), ...search] };
    sort = { createdAt: 1 };
  } else if (query.view === "upcoming") {
    filter = { $and: [upcomingFilter(now), ...search] };
    sort = { slotStart: 1 };
  } else {
    to = query.to ?? today;
    from = query.from ?? addDays(to, -29);
    if (from > to) throw new HttpError(400, "The start date must not be after the end date");
    const status =
      query.status === "not_seated"
        ? { status: { $in: ["pending", "confirmed"] }, slotEnd: { $lte: now } }
        : query.status
          ? { status: query.status }
          : {};
    filter = { $and: [historyFilter(now), { bookingDate: { $gte: from, $lte: to } }, status, ...search] };
    sort = { slotStart: -1, _id: -1 };
  }

  const [rows, total, tables, requests, upcoming] = await Promise.all([
    repo.browse(filter, sort, query.limit),
    repo.count(filter),
    repo.listBookableTables(),
    repo.count(requestFilter(now)),
    repo.count(upcomingFilter(now)),
  ]);
  const tableCode = new Map(tables.map((t) => [t._id.toString(), t.code]));
  return {
    view: query.view,
    today,
    from,
    to,
    total,
    hasMore: total > rows.length,
    counts: { requests, upcoming },
    bookings: rows.map((b) => {
      const ended = b.slotEnd <= now;
      return {
        ...b,
        phoneDisplay: displayPhone(b.phone),
        tableCode: b.tableId ? (tableCode.get(b.tableId.toString()) ?? null) : null,
        /** What happened, for the history: its status, or not_seated when its time ended while pending or confirmed. */
        outcome: (b.status === "pending" || b.status === "confirmed") && ended ? "not_seated" : b.status,
        /** Its time has started but it has not been seated. */
        late: (b.status === "pending" || b.status === "confirmed") && b.slotStart <= now && !ended,
      };
    }),
  };
}
