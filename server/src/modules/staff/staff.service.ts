import { RequestContext } from "../../core/context";
import { IStaff, IStaffPayslip } from "../../models/Staff";
import { writeAudit } from "../../utils/audit";
import { HttpError } from "../../utils/httpError";
import { computePayslip, hoursBetween, overtimeFromTimes, dayThresholds, statusFromHours } from "./staff.payroll";
import {
  attendanceDateOf,
  dayMinutes,
  DOUBLE_SCAN_MINUTES,
  firstAndLast,
  fromMinutes,
  normalizeMachineId,
  parsePunchTable,
  toMinutes,
  type Punch,
} from "./staff.punches";
import { StaffRepository } from "./staff.repository";
import type {
  CreateAdjustmentInput,
  CreateStaffInput,
  MarkAttendanceInput,
  PunchImportInput,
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

/** Two people can't share a machine id (compared without leading zeros: 007 is 7). */
async function assertMachineIdFree(ctx: RequestContext, biometricId: string | undefined, exceptStaffId?: string) {
  if (!biometricId) return;
  const key = normalizeMachineId(biometricId);
  const others = await repo(ctx).listStaff();
  const clash = others.find((o) => String(o._id) !== exceptStaffId && o.biometricId && normalizeMachineId(o.biometricId) === key);
  if (clash) throw new HttpError(409, `Machine ID ${biometricId} is already used by ${clash.name}`);
}

export async function createStaff(ctx: RequestContext, input: CreateStaffInput) {
  await assertMachineIdFree(ctx, input.biometricId);
  const staff = await repo(ctx).createStaff(tidyAddresses(input));
  await writeAudit(ctx, "staff.create", `Added staff "${staff.name}"`);
  return staff;
}

export async function updateStaff(ctx: RequestContext, id: string, input: UpdateStaffInput) {
  const staff = await repo(ctx).findStaff(id);
  if (!staff) throw new HttpError(404, "Staff member not found");
  const { leftOn, ...rest } = input;
  await assertMachineIdFree(ctx, rest.biometricId, id);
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

/** What one day's punches (and the times already on the row) make of that day's attendance. */
function mergeDay(
  existing: { status: string; overtimeHours: number; checkIn?: string | null; checkOut?: string | null } | undefined,
  punchMinutes: number[],
  staff: IStaff,
  cutoff: string
) {
  // Times already on the row, in the same minutes-into-the-day terms; a check-out before the check-in is past midnight.
  const known: number[] = [];
  if (existing?.checkIn) {
    const inAt = dayMinutes(existing.checkIn, cutoff);
    known.push(inAt);
    if (existing.checkOut) known.push(inAt + ((toMinutes(existing.checkOut) - toMinutes(existing.checkIn) + 1440) % 1440));
  } else if (existing?.checkOut) {
    known.push(dayMinutes(existing.checkOut, cutoff));
  }
  // A second scan a few minutes after the first is a double tap on the reader.
  const kept: number[] = [];
  for (const m of [...new Set([...known, ...punchMinutes])].sort((a, b) => a - b)) {
    if (kept.length === 0 || m - kept[kept.length - 1] >= DOUBLE_SCAN_MINUTES) kept.push(m);
  }
  const { first, last } = firstAndLast(kept);
  const checkIn = fromMinutes(first);
  const checkOut = kept.length > 1 ? fromMinutes(last) : undefined;

  let status = existing?.status ?? "full";
  let overtimeHours = existing?.overtimeHours ?? 0;
  if (checkOut) {
    const worked = hoursBetween(checkIn, checkOut);
    // A day marked by hand as leave or weekly off keeps its status; otherwise the hours decide, as with Check out.
    const byClock = staff.autoStatus !== false && ["full", "half", "absent"].includes(status);
    if (byClock) status = statusFromHours(worked, staff);
    if (staff.autoOvertime !== false) {
      overtimeHours = byClock
        ? status === "full"
          ? Math.max(0, Math.round((worked - dayThresholds(staff).full) * 100) / 100)
          : 0
        : overtimeFromTimes(status as never, checkIn, checkOut, staff.dutyHours);
    }
  }
  const same =
    !!existing &&
    existing.checkIn === checkIn &&
    (existing.checkOut ?? undefined) === checkOut &&
    existing.status === status &&
    existing.overtimeHours === overtimeHours;
  return { row: { status, overtimeHours, checkIn, checkOut: checkOut ?? null }, same };
}

const nameKey = (name: string) => name.toLowerCase().replace(/\s+/g, " ").trim();

/**
 * Works out (and, with `apply`, saves) what a biometric machine's punch file does to attendance: each person's first
 * punch of the day is the check-in and the last is the check-out, and the day's status and overtime follow from the
 * hours like Check out does. Machine ids come from the Staff page; ids not saved yet can be linked to the person
 * whose name matches exactly. Importing the same file twice changes nothing the second time.
 */
async function runPunchImport(ctx: RequestContext, input: PunchImportInput, apply: boolean) {
  const r = repo(ctx);
  const parsed = parsePunchTable(input.rows);
  if (parsed.punches.length === 0) {
    throw new HttpError(400, parsed.problems[0]?.reason ?? "No punches were found in this file");
  }
  const cutoff = input.nightCutoff;
  const everyone = await r.listStaff();

  // Which person each machine id is.
  const byKey = new Map<string, (typeof everyone)[number]>();
  for (const s of everyone) if (s.biometricId) byKey.set(normalizeMachineId(s.biometricId), s);

  const perId = new Map<string, { name?: string; punches: Punch[] }>();
  for (const p of parsed.punches) {
    const entry = perId.get(p.id) ?? { punches: [] };
    entry.name = entry.name ?? p.name;
    entry.punches.push(p);
    perId.set(p.id, entry);
  }

  const linked = new Set<string>();
  const links: { machineId: string; staffId: string }[] = [];
  if (input.linkByName) {
    const free = everyone.filter((s) => !s.biometricId && s.active);
    for (const [id, entry] of perId) {
      if (byKey.has(id) || !entry.name) continue;
      const matches = free.filter((s) => nameKey(s.name) === nameKey(entry.name!) && !linked.has(String(s._id)));
      if (matches.length !== 1) continue;
      byKey.set(id, matches[0]);
      linked.add(String(matches[0]._id));
      links.push({ machineId: id, staffId: String(matches[0]._id) });
    }
  }

  const dates = parsed.punches.map((p) => attendanceDateOf(p.date, p.time, cutoff)).sort();
  const from = dates[0];
  const to = dates[dates.length - 1];
  const existing = await r.attendanceBetween(from, to);
  const existingBy = new Map(existing.map((a) => [`${a.staffId}|${a.date}`, a]));
  const paid = new Map<string, boolean>();
  const monthPaid = async (staffId: string, month: string) => {
    const key = `${staffId}|${month}`;
    if (!paid.has(key)) paid.set(key, await r.monthIsPaid(staffId, month));
    return paid.get(key)!;
  };

  const people: {
    staffId: string;
    name: string;
    machineId: string;
    punches: number;
    newDays: number;
    updatedDays: number;
    sameDays: number;
    skippedDays: number;
    linkedByName: boolean;
  }[] = [];
  const unmatched: { machineId: string; name?: string; punches: number }[] = [];
  const skipped: { name: string; date: string; reason: string }[] = [];
  const writes: { staffId: string; date: string; row: Record<string, unknown> }[] = [];
  const totals = { newDays: 0, updatedDays: 0, sameDays: 0, skippedDays: 0 };

  for (const [id, entry] of perId) {
    const person = byKey.get(id);
    if (!person) {
      unmatched.push({ machineId: id, name: entry.name, punches: entry.punches.length });
      continue;
    }
    const staffId = String(person._id);
    const summary = {
      staffId,
      name: person.name,
      machineId: id,
      punches: entry.punches.length,
      newDays: 0,
      updatedDays: 0,
      sameDays: 0,
      skippedDays: 0,
      linkedByName: linked.has(staffId),
    };
    // The minutes of every punch, by the attendance day it counts to.
    const days = new Map<string, number[]>();
    for (const p of entry.punches) {
      const date = attendanceDateOf(p.date, p.time, cutoff);
      days.set(date, [...(days.get(date) ?? []), dayMinutes(p.time, cutoff)]);
    }
    for (const [date, minutes] of [...days].sort((a, b) => a[0].localeCompare(b[0]))) {
      const skip = async (reason: string) => {
        summary.skippedDays++;
        totals.skippedDays++;
        if (skipped.length < 50) skipped.push({ name: person.name, date, reason });
      };
      if (!person.active && !person.leftOn) {
        await skip("This person is no longer active");
        continue;
      }
      if (person.leftOn && date > person.leftOn) {
        await skip(`Left on ${person.leftOn}`);
        continue;
      }
      if (await monthPaid(staffId, date.slice(0, 7))) {
        await skip(`The ${date.slice(0, 7)} payslip is already paid`);
        continue;
      }
      const old = existingBy.get(`${staffId}|${date}`);
      const { row, same } = mergeDay(old, minutes, person, cutoff);
      if (same) {
        summary.sameDays++;
        totals.sameDays++;
      } else {
        if (old) {
          summary.updatedDays++;
          totals.updatedDays++;
        } else {
          summary.newDays++;
          totals.newDays++;
        }
        writes.push({ staffId, date, row });
      }
    }
    people.push(summary);
  }

  if (apply) {
    for (const link of links) {
      await r.setBiometricId(link.staffId, link.machineId);
    }
    for (const w of writes) await r.upsertAttendance(w.staffId, w.date, w.row);
    await writeAudit(
      ctx,
      "staff.attendance.import",
      `Imported ${parsed.punches.length} punches from the biometric machine (${from} to ${to}): ${totals.newDays} days added, ${totals.updatedDays} updated` +
        (links.length ? `, ${links.length} machine id${links.length === 1 ? "" : "s"} linked by name` : "")
    );
  }

  return {
    applied: apply,
    file: { punches: parsed.punches.length, from, to, headerFound: parsed.headerFound },
    people: people.sort((a, b) => a.name.localeCompare(b.name)),
    unmatched: unmatched.sort((a, b) => b.punches - a.punches),
    skipped,
    totals: { ...totals, linked: links.length },
    problems: parsed.problems.slice(0, 30),
    problemCount: parsed.problems.length,
  };
}

export const previewPunchImport = (ctx: RequestContext, input: PunchImportInput) => runPunchImport(ctx, input, false);
export const applyPunchImport = (ctx: RequestContext, input: PunchImportInput) => runPunchImport(ctx, input, true);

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
