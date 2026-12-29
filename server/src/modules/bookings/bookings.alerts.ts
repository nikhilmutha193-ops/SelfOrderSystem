import { RequestContext } from "../../core/context";
import Restaurant, { IBookingAlerts } from "../../models/Restaurant";
import { writeAudit, writeAuditAs } from "../../utils/audit";
import { resolveZone } from "../../utils/businessDay";
import { HttpError } from "../../utils/httpError";
import { describeError, logger } from "../../utils/logger";
import { checkSend, noteSend } from "../../utils/otp";
import { displayPhone, normalizePhone } from "../../utils/phone";
import { trySendSms } from "../../utils/sms";
import { renderSms, smsTextFor } from "../../utils/smsTexts";
import { smsLimitsFor } from "../otp/otp.limits";
import { BookingsRepository } from "./bookings.repository";

/** How many of the restaurant's own phones a new booking request can be texted to. */
export const MAX_ALERT_MOBILES = 5;
/** The guest's note is cut to this many characters in the text. */
const NOTE_MAX = 60;

/** "******3210": enough to tell numbers apart in the admin and the log. */
export function maskMobile(mobile: string): string {
  const digits = mobile.replace(/\D/g, "");
  return digits.length >= 4 ? `******${digits.slice(-4)}` : "******";
}

/** A real Indian mobile, as "91" + 10 digits, or null. */
function indianMobile(raw: string): string | null {
  const phone = normalizePhone(raw);
  return phone && /^91[6-9]\d{9}$/.test(phone) ? phone : null;
}

async function loadAlerts(restaurantId: string) {
  const restaurant = await Restaurant.findById(restaurantId).select("bookingAlerts name smsTexts timezone");
  if (!restaurant) throw new HttpError(404, "Restaurant not found");
  return restaurant;
}

function view(alerts: IBookingAlerts | undefined) {
  return {
    enabled: !!alerts?.enabled,
    maxMobiles: MAX_ALERT_MOBILES,
    mobiles: (alerts?.mobiles ?? []).map((m) => ({
      id: m._id?.toString() ?? "",
      mobile: maskMobile(m.mobile),
      name: m.name ?? "",
      addedByName: m.addedByName ?? "",
      addedAt: m.addedAt ?? null,
    })),
  };
}

const label = (m: { mobile: string; name?: string }) => `${maskMobile(m.mobile)}${m.name ? ` (${m.name})` : ""}`;

export async function getBookingAlerts(ctx: RequestContext) {
  return view((await loadAlerts(ctx.restaurantId)).toObject().bookingAlerts);
}

export async function setBookingAlertsEnabled(ctx: RequestContext, enabled: boolean) {
  const restaurant = await loadAlerts(ctx.restaurantId);
  const alerts = restaurant.toObject().bookingAlerts ?? { enabled: false, mobiles: [] };
  if (enabled && alerts.mobiles.length === 0) {
    throw new HttpError(400, "Add a mobile number first, then switch the texts on");
  }
  if (alerts.enabled !== enabled) {
    restaurant.set("bookingAlerts.enabled", enabled);
    await restaurant.save();
    await writeAudit(
      ctx,
      "bookings.alerts",
      enabled ? "New booking requests will be texted to the restaurant's numbers" : "Stopped texting new booking requests"
    );
  }
  return view(restaurant.toObject().bookingAlerts);
}

export async function addBookingAlertMobile(ctx: RequestContext, input: { mobile: string; name?: string }) {
  const mobile = indianMobile(input.mobile);
  if (!mobile) throw new HttpError(400, "Enter a valid 10-digit mobile number");
  const restaurant = await loadAlerts(ctx.restaurantId);
  const list = restaurant.toObject().bookingAlerts?.mobiles ?? [];
  if (list.some((m) => m.mobile === mobile)) throw new HttpError(409, `${maskMobile(mobile)} is already on the list`);
  if (list.length >= MAX_ALERT_MOBILES) {
    throw new HttpError(409, `There can be at most ${MAX_ALERT_MOBILES} numbers. Remove one first.`);
  }
  const name = (input.name ?? "").trim().slice(0, 40);
  const addedByName = ctx.admin?.username ?? "";
  restaurant.set("bookingAlerts.mobiles", [...list, { mobile, name, addedByName, addedAt: new Date() }]);
  await restaurant.save();
  await writeAudit(ctx, "bookings.alerts", `Added ${label({ mobile, name })} to the numbers new booking requests are texted to`);
  return view(restaurant.toObject().bookingAlerts);
}

export async function removeBookingAlertMobile(ctx: RequestContext, id: string) {
  const restaurant = await loadAlerts(ctx.restaurantId);
  const alerts = restaurant.toObject().bookingAlerts ?? { enabled: false, mobiles: [] };
  const gone = alerts.mobiles.find((m) => m._id?.toString() === id);
  if (!gone) throw new HttpError(404, "That number is not on the list");
  const left = alerts.mobiles.filter((m) => m._id?.toString() !== id);
  restaurant.set("bookingAlerts.mobiles", left);
  // With no number left there is nobody to text.
  if (left.length === 0) restaurant.set("bookingAlerts.enabled", false);
  await restaurant.save();
  await writeAudit(
    ctx,
    "bookings.alerts",
    `Removed ${label(gone)} from the numbers new booking requests are texted to${left.length === 0 && alerts.enabled ? "; that was the last one, so the texts are switched off" : ""}`
  );
  return view(restaurant.toObject().bookingAlerts);
}

interface AlertValues {
  name: string;
  phone: string;
  guests: string;
  date: string;
  time: string;
  note: string;
}

/** Texts every number once; counts against the restaurant's texts per hour (Text messages → Sending limits). */
async function textAll(restaurantId: string, mobiles: { mobile: string; name?: string }[], message: string) {
  const limits = await smsLimitsFor(restaurantId);
  const check = checkSend(restaurantId, "booking-alert", mobiles.length, {
    cooldownSeconds: 0,
    perLoginPerHour: 100_000,
    perRestaurantPerHour: limits.restaurantPerHour,
  });
  if (!check.ok) {
    return mobiles.map((m) => ({ ...m, ok: false, detail: "the restaurant's texts per hour limit was reached" }));
  }
  const results = [];
  for (const m of mobiles) {
    const outcome = await trySendSms(m.mobile, message, restaurantId);
    results.push({ ...m, ok: outcome.ok, detail: outcome.detail, requestId: outcome.requestId });
  }
  noteSend(restaurantId, "booking-alert", results.filter((r) => r.ok).length);
  return results;
}

/** Texts a guest's new booking request to the restaurant's numbers (switched on in Bookings → Settings). */
export async function alertStaffOfBooking(restaurantId: string, bookingId: string): Promise<void> {
  try {
    const repo = new BookingsRepository(restaurantId);
    const [booking, restaurant] = await Promise.all([
      repo.findById(bookingId),
      Restaurant.findById(restaurantId).select("bookingAlerts name smsTexts timezone").lean(),
    ]);
    const alerts = restaurant?.bookingAlerts;
    if (!booking || !alerts?.enabled || !alerts.mobiles?.length) return;
    const zone = resolveZone(restaurant?.timezone);
    const note = (booking.notes ?? "").trim();
    const values: AlertValues = {
      name: booking.customerName,
      phone: displayPhone(booking.phone),
      guests: String(booking.partySize),
      date: booking.bookingDate,
      time: booking.slotStart.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: zone }),
      note: note ? `Note: "${note.length > NOTE_MAX ? `${note.slice(0, NOTE_MAX - 1)}…` : note}".` : "",
    };
    const message = renderSms(smsTextFor(restaurant, "bookingAlert").template, {
      ...values,
      restaurant: restaurant?.name ?? "our restaurant",
    });
    const results = await textAll(restaurantId, alerts.mobiles, message);
    for (const r of results) {
      await writeAuditAs(
        restaurantId,
        { name: "system" },
        "bookings.alert",
        r.ok
          ? `Texted ${booking.customerName}'s booking request (${values.date} ${values.time}) to ${label(r)}${"requestId" in r && r.requestId ? `; Fast2SMS request ${r.requestId}` : ""}`
          : `Could not text ${booking.customerName}'s booking request to ${label(r)}: ${r.detail}`
      );
    }
  } catch (err) {
    logger.error("bookings: texting a new booking request to the restaurant failed", describeError(err));
  }
}

/** One test text to every number, so the owner sees it arrive. */
export async function sendBookingAlertTest(ctx: RequestContext) {
  const restaurant = await loadAlerts(ctx.restaurantId);
  const mobiles = restaurant.toObject().bookingAlerts?.mobiles ?? [];
  if (mobiles.length === 0) throw new HttpError(400, "Add a mobile number first");
  const message = renderSms(smsTextFor(restaurant, "bookingAlert").template, {
    name: "Test guest",
    phone: "98450 00000",
    guests: "2",
    date: "today",
    time: "8:00 pm",
    note: "(This is a test.)",
    restaurant: restaurant.name ?? "our restaurant",
  });
  const results = await textAll(ctx.restaurantId, mobiles, message);
  await writeAudit(
    ctx,
    "bookings.alerts",
    `Sent a test booking request text: ${results.map((r) => `${label(r)} ${r.ok ? "sent" : `not sent (${r.detail})`}`).join(", ")}`
  );
  return { results: results.map((r) => ({ mobile: maskMobile(r.mobile), name: r.name ?? "", ok: r.ok, detail: r.detail })) };
}
