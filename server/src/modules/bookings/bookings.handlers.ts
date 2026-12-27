import { on } from "../../core/events";
import { resolveZone } from "../../utils/businessDay";
import { sendSms } from "../../utils/sms";
import { renderSms, smsTextFor } from "../../utils/smsTexts";
import { alertStaffOfBooking } from "./bookings.alerts";
import { BookingsRepository } from "./bookings.repository";

function formatSlotTime(date: Date, timeZone: string): string {
  return date.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", hour12: true, timeZone });
}

/**
 * Texts the guest when their booking is confirmed or falls through (cancelled/no-show) - the two
 * moments they'd actually want to know about. Nothing sends on the initial request, since that's
 * still pending and staff might change the time/table before confirming.
 */
export function registerBookingHandlers() {
  // A guest's own request (website or table sign-in page): tell them it arrived and will be confirmed.
  on("booking.requested", async ({ restaurantId, bookingId }) => {
    // The restaurant's own phones hear about it too, when switched on (Bookings → Settings).
    await alertStaffOfBooking(restaurantId, bookingId);
    const repo = new BookingsRepository(restaurantId);
    const [booking, restaurant] = await Promise.all([repo.findById(bookingId), repo.findRestaurant()]);
    if (!booking) return;
    const text = smsTextFor(restaurant, "bookingRequested");
    if (!text.enabled) return;
    await sendSms(
      booking.phone,
      renderSms(text.template, {
        name: booking.customerName,
        restaurant: restaurant?.name ?? "our restaurant",
        date: booking.bookingDate,
        time: formatSlotTime(booking.slotStart, resolveZone(restaurant?.timezone)),
        guests: String(booking.partySize),
      }),
      restaurantId
    );
  });

  on("booking.confirmed", async ({ restaurantId, bookingId }) => {
    const repo = new BookingsRepository(restaurantId);
    const [booking, restaurant] = await Promise.all([repo.findById(bookingId), repo.findRestaurant()]);
    if (!booking) return;
    const table = booking.tableId ? await repo.findTable(booking.tableId.toString()) : null;
    const time = formatSlotTime(booking.slotStart, resolveZone(restaurant?.timezone));
    // The wording and the switch are the restaurant's (Restaurant Settings → Text messages).
    const text = smsTextFor(restaurant, "bookingConfirmed");
    if (!text.enabled) return;
    await sendSms(
      booking.phone,
      renderSms(text.template, {
        name: booking.customerName,
        restaurant: restaurant?.name ?? "our restaurant",
        date: booking.bookingDate,
        time,
        guests: String(booking.partySize),
        table: table?.code ?? "",
      }),
      restaurantId
    );
  });

  on("booking.cancelled", async ({ restaurantId, bookingId, status }) => {
    const repo = new BookingsRepository(restaurantId);
    const [booking, restaurant] = await Promise.all([repo.findById(bookingId), repo.findRestaurant()]);
    if (!booking) return;
    const what = status === "no_show" ? "was marked as a no-show" : "has been cancelled";
    const text = smsTextFor(restaurant, "bookingCancelled");
    if (!text.enabled) return;
    await sendSms(
      booking.phone,
      renderSms(text.template, {
        name: booking.customerName,
        restaurant: restaurant?.name ?? "our restaurant",
        date: booking.bookingDate,
        status: what,
        reason: status === "no_show" ? "" : booking.cancelReason ?? "",
      }),
      restaurantId
    );
  });
}
