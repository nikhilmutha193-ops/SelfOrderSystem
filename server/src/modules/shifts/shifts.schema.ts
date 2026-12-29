import { z } from "zod";

import { blankToUndefined } from "../../core/validate";

const amount = z.number({ error: "Enter an amount" }).min(0, { error: "Amounts can't be negative" });

export const openShiftSchema = z.object({ openingFloat: amount });

export const cashMovementSchema = z.object({
  type: z.enum(["in", "out"], { error: "Choose cash in or cash out" }),
  amount: z.number({ error: "Enter an amount" }).positive({ error: "Enter an amount more than zero" }),
  reason: z
    .string({ error: "A reason is required" })
    .trim()
    .min(3, { error: "A reason is required" })
    .max(120, { error: "Keep the reason under 120 characters" }),
});

export const closeShiftSchema = z.object({
  countedCash: amount,
  note: blankToUndefined(z.string().trim().max(200, { error: "Keep the note under 200 characters" })),
});

const businessDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, { error: "Dates must be in YYYY-MM-DD format" });

export const dayQuery = z.object({ date: blankToUndefined(businessDate) });

export const closeDaySchema = z.object({
  date: blankToUndefined(businessDate),
  carryForward: z.boolean().optional(),
});

/**
 * `scope=day` is the cashier's view: only the shifts of one business day (today unless `date` is given).
 * Without it the list is the history for the admin, newest first, optionally between two business dates.
 */
export const shiftListQuery = z.object({
  scope: blankToUndefined(z.enum(["day"])),
  date: blankToUndefined(businessDate),
  from: blankToUndefined(businessDate),
  to: blankToUndefined(businessDate),
  limit: blankToUndefined(z.coerce.number().int().min(1).max(500)),
});

/** The cash in / out history across shifts: every movement between two business dates, newest first. */
export const cashMovementListQuery = z.object({
  from: blankToUndefined(businessDate),
  to: blankToUndefined(businessDate),
  type: blankToUndefined(z.enum(["in", "out"], { error: "Choose cash in or cash out" })),
  person: blankToUndefined(z.string().trim().max(60)),
  limit: blankToUndefined(z.coerce.number().int().min(1).max(2000)),
});

export const dateParams = z.object({ date: businessDate });

export type ShiftListQuery = z.output<typeof shiftListQuery>;
export type CashMovementListQuery = z.output<typeof cashMovementListQuery>;
export type CashMovementInput = z.output<typeof cashMovementSchema>;
export type CloseShiftInput = z.output<typeof closeShiftSchema>;
export type CloseDayInput = z.output<typeof closeDaySchema>;
