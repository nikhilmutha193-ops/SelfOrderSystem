import { RequestContext } from "../../core/context";
import { IStaff, IStaffPayslip } from "../../models/Staff";
import { writeAudit } from "../../utils/audit";
import { HttpError } from "../../utils/httpError";
import { computePayslip, hoursBetween, overtimeFromTimes, dayThresholds, statusFromHours } from "./staff.payroll";
import { StaffRepository } from "./staff.repository";
import type {
  CreateAdjustmentInput,
  CreateStaffInput,
  MarkAttendanceInput,
  UpdateStaffInput,
} from "./staff.schema";

const todayIst = () =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());

const repo = (ctx: RequestContext) => new StaffRepository(ctx.restaurantId);

function tidyAddresses<T extends { sameAddress?: boolean; currentAddress?: string; permanentAddress?: string }>(data: T): T {
  if (data.sameAddress) return { ...data, permanentAddress: data.currentAddress };
  return data;
}

export const listStaff = (ctx: RequestContext, active?: boolean) => repo(ctx).listStaff(active);

export async function getStaff(ctx: RequestContext, id: string) {
  const r = repo(ctx);
  const staff = await r.findStaff(id);
  if (!staff) throw new HttpError(404, "Staff member not found");
  return { ...staff.toObject(), payslips: await r.payslipsOf(id) };
}

export async function createStaff(ctx: RequestContext, input: CreateStaffInput) {
  const staff = await repo(ctx).createStaff(tidyAddresses(input));
  await writeAudit(ctx, "staff.create", `Added staff "${staff.name}"`);
  return staff;
}

export async function updateStaff(ctx: RequestContext, id: string, input: UpdateStaffInput) {
  const staff = await repo(ctx).findStaff(id);
  if (!staff) throw new HttpError(404, "Staff member not found");
  const { leftOn, ...rest } = input;
  const data = tidyAddresses({
    sameAddress: staff.sameAddress,
    currentAddress: staff.currentAddress,
    ...rest,
  }) as Partial<IStaff>;
  staff.set(data);
  if (leftOn !== undefined) staff.leftOn = leftOn ?? undefined;
  // Leaving ends the job: mark inactive. Switching back on clears the date.
  if (leftOn) staff.active = false;
  else if (rest.active === true) staff.leftOn = undefined;
  await staff.save();
  await writeAudit(ctx, "staff.update", `Changed staff "${staff.name}"`);
  return staff;
}

export async function deleteStaff(ctx: RequestContext, id: string) {
  const r = repo(ctx);
  const staff = await r.findStaff(id);
  if (!staff) throw new HttpError(404, "Staff member not found");
  if (await r.hasPayslips(id))
    throw new HttpError(409, "This person has payslips on file. Mark them as left instead of deleting.");
  await r.deleteStaff(id);
  await writeAudit(ctx, "staff.delete", `Deleted staff "${staff.name}"`);
}

async function assertMonthOpen(ctx: RequestContext, staffId: string, month: string) {
  if (await repo(ctx).monthIsPaid(staffId, month))
    throw new HttpError(409, "This month's payslip is already paid. Delete the payslip to change it.");
}

export async function listAttendance(ctx: RequestContext, month: string) {
  return repo(ctx).attendanceForMonth(month);
}

export async function markAttendance(ctx: RequestContext, input: MarkAttendanceInput) {
  const r = repo(ctx);
  const staff = await r.findStaff(input.staffId);
  if (!staff) throw new HttpError(404, "Staff member not found");
  await assertMonthOpen(ctx, input.staffId, input.date.slice(0, 7));
  return r.upsertAttendance(input.staffId, input.date, {
    status: input.status,
    overtimeHours: input.overtimeHours,
    checkIn: input.checkIn || null,
    checkOut: input.checkOut || null,
    note: input.note,
  });
}

const nowIst = () => {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date());
  return parts.replace(/^24:/, "00:");
};
const dayBefore = (date: string) => new Date(Date.parse(`${date}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);

/**
 * The Check in / Check out buttons: they stamp the time now (IST) on today's row. A day can be checked in once; every
 * check-out replaces the one before, so the last check-out of the day stays; a night shift that checked in yesterday and never out is checked out on yesterday's row.
 * Changing a time afterwards is done from the date wise view (markAttendance).
 */
export async function clock(ctx: RequestContext, staffId: string, action: "in" | "out") {
  const r = repo(ctx);
  const staff = await r.findStaff(staffId);
  if (!staff) throw new HttpError(404, "Staff member not found");
  if (!staff.active) throw new HttpError(409, "This person has left");
  const today = todayIst();
  const time = nowIst();
  let row = await r.findAttendance(staffId, today);
  if (action === "in") {
    if (row?.checkIn) throw new HttpError(409, `Already checked in at ${row.checkIn}`);
    await assertMonthOpen(ctx, staffId, today.slice(0, 7));
    return r.upsertAttendance(staffId, today, {
      status: row?.status ?? "full",
      overtimeHours: row?.overtimeHours ?? 0,
      checkIn: time,
    });
  }
  let date = today;
  if (!row?.checkIn) {
    const yesterday = await r.findAttendance(staffId, dayBefore(today));
    if (yesterday?.checkIn && !yesterday.checkOut) {
      row = yesterday;
      date = dayBefore(today);
    }
  }
  if (!row?.checkIn) throw new HttpError(409, "Check in first");
  await assertMonthOpen(ctx, staffId, date.slice(0, 7));
  const worked = hoursBetween(row.checkIn, time);
  const update: Record<string, unknown> = { checkOut: time };
  // A day marked by hand as leave or weekly off keeps its status; otherwise the hours decide full, half or absent.
  const byClock = staff.autoStatus !== false && ["full", "half", "absent"].includes(row.status);
  const status = byClock ? statusFromHours(worked, staff) : row.status;
  if (byClock) update.status = status;
  if (staff.autoOvertime !== false) {
    // With the status taken from the clock, only hours beyond a full day are overtime.
    update.overtimeHours = byClock
      ? status === "full"
        ? Math.max(0, Math.round((worked - dayThresholds(staff).full) * 100) / 100)
        : 0
      : overtimeFromTimes(row.status, row.checkIn, time, staff.dutyHours);
  }
  return r.upsertAttendance(staffId, date, update);
}

export async function removeAttendance(ctx: RequestContext, staffId: string, date: string) {
  await assertMonthOpen(ctx, staffId, date.slice(0, 7));
  if (!(await repo(ctx).removeAttendance(staffId, date))) throw new HttpError(404, "Nothing was marked for that day");
}

export const listAdjustments = (ctx: RequestContext, month: string, staffId?: string) =>
  repo(ctx).adjustments(month, staffId);

export async function createAdjustment(ctx: RequestContext, input: CreateAdjustmentInput) {
  const r = repo(ctx);
  const staff = await r.findStaff(input.staffId);
  if (!staff) throw new HttpError(404, "Staff member not found");
  await assertMonthOpen(ctx, input.staffId, input.month);
  const row = await r.createAdjustment(input);
  await writeAudit(ctx, "staff.adjustment", `${input.type} of ${input.amount} for "${staff.name}" (${input.month})`);
  return row;
}

export async function removeAdjustment(ctx: RequestContext, id: string) {
  const r = repo(ctx);
  const row = await r.findAdjustment(id);
  if (!row) throw new HttpError(404, "Entry not found");
  await assertMonthOpen(ctx, String(row.staffId), row.month);
  await r.removeAdjustment(id);
  await writeAudit(ctx, "staff.adjustment.remove", `Removed ${row.type} of ${row.amount} (${row.month})`);
}

/** Live figures for one person and month. */
async function figuresFor(ctx: RequestContext, staff: IStaff, month: string) {
  const r = repo(ctx);
  const [days, adj] = await Promise.all([r.attendanceFor(String(staff._id), month), r.adjustments(month, String(staff._id))]);
  return { figures: computePayslip(staff, days, adj), adjustments: adj };
}

/** Everybody's month at a glance: live figures and the saved payslip, if any. */
export async function payroll(ctx: RequestContext, month: string) {
  const r = repo(ctx);
  const [staff, attendance, adjustments, payslips] = await Promise.all([
    r.listStaff(),
    r.attendanceForMonth(month),
    r.adjustments(month),
    r.payslipsForMonth(month),
  ]);
  const rows = [];
  for (const s of staff) {
    const id = String(s._id);
    const days = attendance.filter((a) => String(a.staffId) === id);
    const adj = adjustments.filter((a) => String(a.staffId) === id);
    const slip = payslips.find((p) => String(p.staffId) === id);
    // Leavers only show for months they have something in.
    if (!s.active && !slip && days.length === 0 && adj.length === 0) continue;
    rows.push({
      staffId: id,
      name: s.name,
      designation: s.designation,
      active: s.active,
      figures: slip ?? computePayslip(s, days, adj),
      payslipId: slip ? String(slip._id) : null,
      status: slip ? slip.status : "none",
    });
  }
  return {
    month,
    rows,
    totals: {
      netPay: Math.round(rows.reduce((t, x) => t + x.figures.netPay, 0) * 100) / 100,
      overtimePay: Math.round(rows.reduce((t, x) => t + x.figures.overtimePay, 0) * 100) / 100,
    },
  };
}

export async function generatePayslip(ctx: RequestContext, staffId: string, month: string) {
  const r = repo(ctx);
  const staff = await r.findStaff(staffId);
  if (!staff) throw new HttpError(404, "Staff member not found");
  const existing = await r.findPayslipByStaffMonth(staffId, month);
  if (existing?.status === "paid")
    throw new HttpError(409, "This payslip is already paid. Delete it to make it again.");
  const { figures, adjustments } = await figuresFor(ctx, staff.toObject(), month);
  const data = {
    ...figures,
    staffName: staff.name,
    designation: staff.designation,
    mobile: staff.mobile,
    adjustments: adjustments.map((a) => ({ type: a.type, amount: a.amount, note: a.note })),
  };
  let slip: IStaffPayslip | null;
  if (existing) {
    existing.set(data);
    slip = await existing.save();
  } else {
    slip = await r.createPayslip({ ...data, staffId, month });
  }
  await writeAudit(ctx, "staff.payslip", `Made payslip for "${staff.name}" (${month})`);
  return slip;
}

export async function markPayslipPaid(ctx: RequestContext, id: string, input: { paidOn?: string; method?: string }) {
  const slip = await repo(ctx).findPayslip(id);
  if (!slip) throw new HttpError(404, "Payslip not found");
  slip.status = "paid";
  slip.paidOn = input.paidOn ?? todayIst();
  slip.paidMethod = input.method;
  await slip.save();
  await writeAudit(ctx, "staff.payslip.paid", `Paid ${slip.netPay} to "${slip.staffName}" (${slip.month})`);
  return slip;
}

export async function deletePayslip(ctx: RequestContext, id: string) {
  const slip = await repo(ctx).findPayslip(id);
  if (!slip) throw new HttpError(404, "Payslip not found");
  await slip.deleteOne();
  await writeAudit(ctx, "staff.payslip.delete", `Deleted payslip of "${slip.staffName}" (${slip.month})`);
}

export async function getPayslip(ctx: RequestContext, id: string) {
  const slip = await repo(ctx).findPayslip(id);
  if (!slip) throw new HttpError(404, "Payslip not found");
  return slip.toObject();
}
