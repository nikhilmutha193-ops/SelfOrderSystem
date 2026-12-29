import type {
  AdjustmentType,
  AttendanceStatus,
  IPayslipFigures,
  SalaryType,
} from "../../models/Staff";

export const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

export interface PayrollStaff {
  salaryType: SalaryType;
  baseSalary: number;
  workingDaysPerMonth: number;
  dutyHours: number;
  overtimeRate: number;
  overtimePercent?: number;
}

/**
 * One month's pay. A full day counts 1, a half day 0.5, paid leave 1 and an absent day 0. A monthly
 * salary is divided by the working days to get a day's pay and never goes above the salary itself;
 * a daily wage is paid for each payable day. Overtime is paid per hour at the person's overtime rate,
 * or at the normal hourly rate when none is set.
 */
export function computePayslip(
  staff: PayrollStaff,
  days: { status: AttendanceStatus; overtimeHours: number }[],
  adjustments: { type: AdjustmentType; amount: number }[],
): IPayslipFigures {
  const count = (s: AttendanceStatus) => days.filter((d) => d.status === s).length;
  const fullDays = count("full");
  const halfDays = count("half");
  const leaveDays = count("leave");
  const absentDays = count("absent");
  const payableDays = fullDays + halfDays * 0.5 + leaveDays;
  const overtimeHours = round2(days.reduce((sum, d) => sum + (d.overtimeHours || 0), 0));

  const percent = staff.overtimePercent ?? 100;

  const dayRate =
    staff.salaryType === "daily" ? staff.baseSalary : staff.baseSalary / Math.max(1, staff.workingDaysPerMonth);
  const hourly = dayRate / Math.max(1, staff.dutyHours);
  const overtimeRate = staff.overtimeRate > 0 ? staff.overtimeRate : round2((hourly * percent) / 100);

  let earned = dayRate * payableDays;
  if (staff.salaryType === "monthly") earned = Math.min(earned, staff.baseSalary);
  const earnedSalary = round2(earned);
  const overtimePay = round2(overtimeHours * overtimeRate);

  const sum = (t: AdjustmentType) => round2(adjustments.filter((a) => a.type === t).reduce((s, a) => s + a.amount, 0));
  const bonus = sum("bonus");
  const allowance = sum("allowance");
  const advance = sum("advance");
  const deduction = sum("deduction");

  const grossPay = round2(earnedSalary + overtimePay + bonus + allowance);
  const totalDeductions = round2(advance + deduction);
  return {
    salaryType: staff.salaryType,
    baseSalary: staff.baseSalary,
    dayRate: round2(dayRate),
    overtimeRate,
    fullDays,
    halfDays,
    leaveDays,
    absentDays,
    payableDays,
    overtimeHours,
    overtimePercent: percent,
    earnedSalary,
    overtimePay,
    bonus,
    allowance,
    advance,
    deduction,
    grossPay,
    totalDeductions,
    netPay: round2(grossPay - totalDeductions),
  };
}

/** Hours between two HH:mm times; a check-out earlier than the check-in means the next day. */
export function hoursBetween(checkIn: string, checkOut: string): number {
  const [h1, m1] = checkIn.split(":").map(Number);
  const [h2, m2] = checkOut.split(":").map(Number);
  let minutes = h2 * 60 + m2 - (h1 * 60 + m1);
  if (minutes < 0) minutes += 24 * 60;
  return round2(minutes / 60);
}

/**
 * Overtime from the clock: the hours worked beyond what the day was meant to be (the duty hours for a full day, half
 * of them for a half day). Other statuses (leave, absent, weekly off) have no duty to go beyond, so they give 0.
 */
export function overtimeFromTimes(status: AttendanceStatus, checkIn: string, checkOut: string, dutyHours: number): number {
  const duty = status === "full" ? dutyHours : status === "half" ? dutyHours / 2 : null;
  if (duty === null) return 0;
  return Math.max(0, round2(hoursBetween(checkIn, checkOut) - duty));
}

export interface DayRules {
  dutyHours: number;
  fullDayHours?: number;
  halfDayHours?: number;
}

/** The hours that make a full day and a half day for a person (0 or unset = the duty hours, and half of a full day). */
export function dayThresholds(r: DayRules): { full: number; half: number } {
  const full = r.fullDayHours && r.fullDayHours > 0 ? r.fullDayHours : r.dutyHours;
  const half = r.halfDayHours && r.halfDayHours > 0 ? r.halfDayHours : full / 2;
  return { full, half: Math.min(half, full) };
}

/** Full day at the full-day hours or more, half day at the half-day hours or more, otherwise absent. */
export function statusFromHours(worked: number, r: DayRules): "full" | "half" | "absent" {
  const t = dayThresholds(r);
  return worked >= t.full ? "full" : worked >= t.half ? "half" : "absent";
}
