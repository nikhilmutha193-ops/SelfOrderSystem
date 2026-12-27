import { z } from "zod";

import { blankToUndefined, objectId } from "../../core/validate";

const bookingDate = z
  .string({ error: "Choose a date" })
  .regex(/^\d{4}-\d{2}-\d{2}$/, { error: "Dates must be in YYYY-MM-DD format" });

const slotTime = z
  .string({ error: "Choose a time slot" })
  .regex(/^([01]\d|2[0-3]):([0-5]\d)$/, { error: "Times must be in HH:mm format" });

export const bookingSettingsSchema = z
  .object({
    enabled: z.boolean(),
    openTime: slotTime,
    closeTime: slotTime,
    slotMinutes: z
      .number()
      .int()
      .min(5, { error: "Slots must be at least 5 minutes" })
      .max(240, { error: "Keep slots at 240 minutes or less" }),
    maxDaysAhead: z
      .number({ error: "Enter how many days ahead guests can book" })
      .int({ error: "Days ahead must be a whole number" })
      .min(1, { error: "Guests must be able to book at least 1 day ahead" })
      .max(180, { error: "Keep advance booking to 180 days or less" })
      .optional(),
    minNoticeMinutes: z
      .number({ error: "Enter the minimum notice in minutes" })
      .int({ error: "The minimum notice must be whole minutes" })
      .min(0, { error: "The minimum notice can't be negative" })
      .max(1440, { error: "Keep the minimum notice to 24 hours (1440 minutes) or less" })
      .optional(),
    maxPartySize: z
      .number({ error: "Enter the largest party size" })
      .int({ error: "The party size must be a whole number" })
      .min(1, { error: "The largest party must be at least 1 guest" })
      .max(100, { error: "Keep the largest party at 100 or less" })
      .optional(),
    showInPos: z.boolean().optional(),
  })
  .refine((v) => v.openTime < v.closeTime, { error: "Opening time must be before closing time", path: ["closeTime"] });

export const availabilityQuery = z.object({ date: bookingDate });

export const createBookingSchema = z.object({
  customerName: z
    .string({ error: "Enter the guest's name" })
    .trim()
    .min(1, { error: "Enter the guest's name" })
    .max(80, { error: "Keep the name under 80 characters" }),
  // A contact number is mandatory - staff need it to confirm/coordinate the booking.
  phone: z
    .string({ error: "A contact number is required" })
    .trim()
    .min(8, { error: "Enter a valid contact number" })
    .max(15, { error: "Enter a valid contact number" }),
  partySize: z
    .number({ error: "Enter the number of guests" })
    .int()
    .min(1, { error: "Party size must be at least 1" })
    .max(100, { error: "Keep party size at 100 or less" }),
  bookingDate,
  slotStart: slotTime,
  notes: blankToUndefined(z.string().trim().max(300, { error: "Keep notes under 300 characters" })),
});

export const listBookingsQuery = z.object({ date: blankToUndefined(bookingDate) });

/** Requests, Upcoming and History on the admin Bookings page. */
export const browseBookingsQuery = z.object({
  view: z.enum(["requests", "upcoming", "history"], { error: "Choose requests, upcoming or history" }),
  /** History only: calendar dates, both included (default: the last 30 days). */
  from: blankToUndefined(bookingDate),
  to: blankToUndefined(bookingDate),
  /** History only. */
  status: blankToUndefined(z.enum(["seated", "cancelled", "no_show", "not_seated"], { error: "Unknown status" })),
  /** A name or part of a mobile number. */
  q: blankToUndefined(z.string().trim().max(60)),
  limit: z.coerce.number().int().min(1).max(1000).default(100),
});
export type BrowseBookingsQuery = z.output<typeof browseBookingsQuery>;

export const confirmBookingSchema = z.object({ tableId: objectId("Choose a table") });

// Every cancellation says why: the guest is told the reason in the cancellation text.
export const cancelBookingSchema = z.object({
  reason: z
    .string({ error: "Choose a reason to cancel the booking" })
    .trim()
    .min(3, { error: "Choose a reason to cancel the booking" })
    .max(200, { error: "Keep the reason under 200 characters" }),
});

/** A guest's own request from the website (`/book`) or the table sign-in page. */
export const publicBookingSchema = createBookingSchema.extend({
  source: z.enum(["website", "table"]).optional(),
});

/** Seating a booking from the POS: the table it goes to (the booked one when left out). */
export const posSeatSchema = z.object({ tableId: blankToUndefined(objectId("Choose a table")) });

export const posBookingsQuery = z.object({
  days: blankToUndefined(z.coerce.number().int().min(1).max(31)),
});

export const bookingParams = z.object({ id: objectId() });

export type BookingSettingsInput = z.output<typeof bookingSettingsSchema>;
export type CreateBookingInput = z.output<typeof createBookingSchema>;
export type ConfirmBookingInput = z.output<typeof confirmBookingSchema>;
export type CancelBookingInput = z.output<typeof cancelBookingSchema>;
export type PosSeatInput = z.output<typeof posSeatSchema>;
export type PublicBookingInput = z.output<typeof publicBookingSchema>;

/** Texting new booking requests to the restaurant's own phones (Bookings → Settings). */
export const bookingAlertsEnabledSchema = z.object({
  enabled: z.boolean({ error: "enabled must be true or false" }),
});
export const bookingAlertMobileSchema = z.object({
  mobile: z.string({ error: "Enter a valid 10-digit mobile number" }).trim().min(1, { error: "Enter a valid 10-digit mobile number" }).max(20),
  name: z.string().trim().max(40, { error: "Keep the name under 40 characters" }).nullish().transform((v) => v ?? ""),
});
export const bookingAlertMobileParams = z.object({ mobileId: z.string().regex(/^[a-f0-9]{24}$/i, { error: "That number is not on the list" }) });
