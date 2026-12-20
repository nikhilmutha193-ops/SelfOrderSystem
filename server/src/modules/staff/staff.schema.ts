import { z } from "zod";

import { objectId } from "../../core/validate";
import { ADJUSTMENT_TYPES, ATTENDANCE_STATUSES, ID_PROOF_TYPES, SALARY_TYPES } from "../../models/Staff";

export const idParams = z.object({ id: objectId("Invalid staff id") });
export const recordParams = z.object({ id: objectId("Invalid id") });

const text = (max: number, msg: string) =>
  z.string().trim().max(max, { error: msg }).optional().transform((v) => v || undefined);
const date = (msg: string) => z.string({ error: msg }).regex(/^\d{4}-\d{2}-\d{2}$/, { error: msg });
const month = z.string({ error: "Choose a month" }).regex(/^\d{4}-(0[1-9]|1[0-2])$/, { error: "Choose a month" });
const money = (msg: string) => z.number({ error: msg }).min(0, { error: msg }).max(10_000_000, { error: msg });

/** An optional HH:mm time; an empty value clears it. */
const clock = (msg: string) =>
  z.string().trim().optional().refine((v) => !v || /^([01]\d|2[0-3]):[0-5]\d$/.test(v), { error: msg });

const staffFields = {
  name: z.string({ error: "Enter the name" }).trim().min(1, { error: "Enter the name" }).max(80, { error: "Keep the name under 80 characters" }),
  designation: text(60, "Keep the designation under 60 characters"),
  mobile: z
    .string({ error: "Enter a mobile number" })
    .trim()
    .regex(/^[0-9+\-\s]{7,20}$/, { error: "Enter a valid mobile number" }),
  email: z
    .string()
    .trim()
    .max(120)
    .optional()
    .transform((v) => v || undefined)
    .refine((v) => !v || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v), { error: "Enter a valid email address" }),
  currentAddress: text(300, "Keep the current address under 300 characters"),
  sameAddress: z.boolean().optional(),
  permanentAddress: text(300, "Keep the permanent address under 300 characters"),
  idProofType: z.enum(ID_PROOF_TYPES, { error: "Choose an ID proof type" }).optional(),
  idProofNumber: text(40, "Keep the ID number under 40 characters"),
  photo: z
    .string()
    .max(200_000, { error: "That photo is too large" })
    .refine((v) => v === "" || /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(v), { error: "Use a JPEG, PNG or WebP photo" })
    .optional()
    .transform((v) => v || undefined),
  workExperience: text(500, "Keep the work experience under 500 characters"),
  education: text(200, "Keep the education under 200 characters"),
  emergencyName: text(80, "Keep the emergency contact name under 80 characters"),
  emergencyRelation: text(40, "Keep the relation under 40 characters"),
  emergencyPhone: z
    .string()
    .trim()
    .optional()
    .transform((v) => v || undefined)
    .refine((v) => !v || /^[0-9+\-\s]{7,20}$/.test(v), { error: "Enter a valid emergency contact number" }),
  biometricId: z
    .string()
    .trim()
    .optional()
    .transform((v) => v || undefined)
    .refine((v) => !v || /^[A-Za-z0-9._-]{1,20}$/.test(v), { error: "Use letters, numbers, dot, dash or underscore, up to 20 characters, for the machine ID" }),
  joiningDate: date("Enter the joining date").optional(),
  active: z.boolean().optional(),
  salaryType: z.enum(SALARY_TYPES, { error: "Choose monthly or daily pay" }).optional(),
  baseSalary: money("Enter a salary of 0 or more").optional(),
  workingDaysPerMonth: z.number().min(1, { error: "Working days must be 1 to 31" }).max(31, { error: "Working days must be 1 to 31" }).optional(),
  dutyHours: z.number().min(1, { error: "Duty hours must be 1 to 24" }).max(24, { error: "Duty hours must be 1 to 24" }).optional(),
  overtimeRate: money("Enter an overtime rate of 0 or more").optional(),
  autoOvertime: z.boolean().optional(),
  autoStatus: z.boolean().optional(),
  fullDayHours: z.number({ error: "Enter the hours of a full day" }).min(0, { error: "Hours must be 0 to 24" }).max(24, { error: "Hours must be 0 to 24" }).optional(),
  halfDayHours: z.number({ error: "Enter the hours of a half day" }).min(0, { error: "Hours must be 0 to 24" }).max(24, { error: "Hours must be 0 to 24" }).optional(),
  overtimePercent: z.number({ error: "Enter the overtime percent" }).min(0, { error: "Overtime percent cannot be negative" }).max(1000, { error: "Overtime percent is at most 1000" }).optional(),
  notes: text(500, "Keep notes under 500 characters"),
};

/** Defaults belong to creating a person only: an update must leave what it does not mention alone. */
export const createStaffSchema = z.object(staffFields).extend({
  sameAddress: z.boolean().default(false),
  active: z.boolean().default(true),
  salaryType: z.enum(SALARY_TYPES, { error: "Choose monthly or daily pay" }).default("monthly"),
  baseSalary: money("Enter a salary of 0 or more").default(0),
  workingDaysPerMonth: z.number().min(1, { error: "Working days must be 1 to 31" }).max(31, { error: "Working days must be 1 to 31" }).default(26),
  dutyHours: z.number().min(1, { error: "Duty hours must be 1 to 24" }).max(24, { error: "Duty hours must be 1 to 24" }).default(8),
  overtimeRate: money("Enter an overtime rate of 0 or more").default(0),
  overtimePercent: z.number({ error: "Enter the overtime percent" }).min(0, { error: "Overtime percent cannot be negative" }).max(1000, { error: "Overtime percent is at most 1000" }).default(100),
});
export const updateStaffSchema = z.object(staffFields).partial().extend({ leftOn: date("Enter a valid date").nullable().optional() });
export const listStaffQuery = z.object({ active: z.enum(["true", "false"]).optional() });

export const attendanceQuery = z.object({ month });
export const markAttendanceSchema = z.object({
  staffId: objectId("Choose a person"),
  date: date("Choose a date"),
  status: z.enum(ATTENDANCE_STATUSES, { error: "Choose full day, half day, leave, absent or weekly off" }),
  overtimeHours: z.number({ error: "Enter overtime hours" }).min(0, { error: "Overtime cannot be negative" }).max(24, { error: "Overtime is at most 24 hours" }).default(0),
  checkIn: clock("Enter the check-in time as hours and minutes"),
  checkOut: clock("Enter the check-out time as hours and minutes"),
  note: text(200, "Keep the note under 200 characters"),
});
export const clockSchema = z.object({
  staffId: objectId("Choose a person"),
  action: z.enum(["in", "out"], { error: "Choose check-in or check-out" }),
});
export const removeAttendanceQuery = z.object({ staffId: objectId("Choose a person"), date: date("Choose a date") });

export const adjustmentsQuery = z.object({ month, staffId: objectId("Choose a person").optional() });
export const createAdjustmentSchema = z.object({
  staffId: objectId("Choose a person"),
  month,
  type: z.enum(ADJUSTMENT_TYPES, { error: "Choose bonus, allowance, advance or deduction" }),
  amount: z.number({ error: "Enter an amount" }).min(0.01, { error: "Enter an amount above 0" }).max(10_000_000, { error: "That amount is too large" }),
  note: text(200, "Keep the note under 200 characters"),
});

/** A time of day, HH:mm. */
const timeOfDay = (msg: string) => z.string({ error: msg }).regex(/^([01]\d|2[0-3]):[0-5]\d$/, { error: msg });

/** The cells of a biometric machine's punch file, row by row (the header row first when there is one). */
export const punchImportSchema = z.object({
  rows: z
    .array(z.array(z.union([z.string(), z.number(), z.boolean(), z.null()])).max(60), { error: "The file has no rows to import" })
    .min(1, { error: "The file has no rows to import" })
    .max(150_000, { error: "That file has too many rows. Import one month at a time." }),
  /** Punches before this time count to the day before (night shifts). 00:00 = calendar days. */
  nightCutoff: timeOfDay("Enter the time as hours and minutes").default("04:00"),
  /** Link machine ids the staff don't have yet to the person whose name matches exactly. */
  linkByName: z.boolean().default(true),
});

export const payrollQuery = z.object({ month });
export const generatePayslipSchema = z.object({ staffId: objectId("Choose a person"), month });
export const markPaidSchema = z.object({
  paidOn: date("Enter the date paid").optional(),
  method: text(30, "Keep the method under 30 characters"),
});

export type CreateStaffInput = z.infer<typeof createStaffSchema>;
export type UpdateStaffInput = z.infer<typeof updateStaffSchema>;
export type MarkAttendanceInput = z.infer<typeof markAttendanceSchema>;
export type PunchImportInput = z.infer<typeof punchImportSchema>;
export type CreateAdjustmentInput = z.infer<typeof createAdjustmentSchema>;
