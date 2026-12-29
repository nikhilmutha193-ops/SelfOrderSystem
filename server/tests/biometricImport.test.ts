import { beforeAll, describe, expect, it } from "vitest";

import { attendanceDateOf, normalizeMachineId, parsePunchTable, parseWhen } from "../src/modules/staff/staff.punches";
import { api, bearer, createWorld, loginAdmin, loginChef } from "./fixtures";

describe("reading a biometric machine's file", () => {
  it("reads dates and times in the ways machines and Excel write them", () => {
    expect(parseWhen("2026-12-18 09:02:11")).toEqual({ date: "2026-12-18", time: "09:02" });
    expect(parseWhen("2026-12-18T21:30:00.000Z")).toEqual({ date: "2026-12-18", time: "21:30" });
    expect(parseWhen("18/12/2026 9:05 PM")).toEqual({ date: "2026-12-18", time: "21:05" });
    expect(parseWhen("18-12-2026 12:10 AM")).toEqual({ date: "2026-12-18", time: "00:10" });
    expect(parseWhen("12/25/2026")).toEqual({ date: "2026-12-25", time: undefined }); // the second number can only be a day
    expect(parseWhen("18/12/26 07:45")).toEqual({ date: "2026-12-18", time: "07:45" });
    expect(parseWhen("18-Dec-2026 07:45")).toEqual({ date: "2026-12-18", time: "07:45" });
    expect(parseWhen("20261218093000")).toEqual({ date: "2026-12-18", time: "09:30" });
    expect(parseWhen("9:05")).toEqual({ date: undefined, time: "09:05" });
    // An Excel serial number: 46375.5 is 2026-12-18 12:00 (only when the column is known to hold dates).
    expect(parseWhen("46374.5", true)).toEqual({ date: "2026-12-18", time: "12:00" });
    expect(parseWhen("46374.5")).toBeNull();
    expect(parseWhen("31/02/2026 09:00")).toEqual({ date: undefined, time: "09:00" });
    expect(parseWhen("hello")).toBeNull();
    expect(parseWhen("")).toBeNull();
  });

  it("normalises machine ids", () => {
    expect(normalizeMachineId("00012")).toBe("12");
    expect(normalizeMachineId(" 12.0 ")).toBe("12");
    expect(normalizeMachineId(12)).toBe("12");
    expect(normalizeMachineId("0")).toBe("0");
    expect(normalizeMachineId("E-07")).toBe("E-07");
  });

  it("finds the columns from a header row, whatever the machine calls them", () => {
    const a = parsePunchTable([
      ["Attendance report"],
      ["User ID", "Name", "Date/Time", "Status"],
      ["7", "Ravi Kumar", "2026-12-18 09:02:11", "Check In"],
      ["007", "Ravi Kumar", "2026-12-18 18:10:00", "Check Out"],
    ]);
    expect(a.headerFound).toBe(true);
    expect(a.problems).toEqual([]);
    expect(a.punches.map((p) => [p.id, p.name, p.date, p.time, p.line])).toEqual([
      ["7", "Ravi Kumar", "2026-12-18", "09:02", 3],
      ["7", "Ravi Kumar", "2026-12-18", "18:10", 4],
    ]);

    // A separate date and time, with "No." as the id and AM/PM times.
    const b = parsePunchTable([
      ["No.", "Name", "Date", "Time"],
      [12, "Priya", "18/12/2026", "9:05 AM"],
      [12, "Priya", "18/12/2026", "06:30 PM"],
    ]);
    expect(b.punches.map((p) => [p.id, p.date, p.time])).toEqual([
      ["12", "2026-12-18", "09:05"],
      ["12", "2026-12-18", "18:30"],
    ]);

    // "AC-No." is the user; "No" next to it is only a row number. Numbers from Excel and serial dates work too.
    const c = parsePunchTable([
      ["No", "AC-No.", "Name", "Date"],
      [1, 5, "Mani", 46374.375],
      [2, 5.0, "Mani", 46374.75],
    ]);
    expect(c.punches.map((p) => [p.id, p.date, p.time])).toEqual([
      ["5", "2026-12-18", "09:00"],
      ["5", "2026-12-18", "18:00"],
    ]);
  });

  it("reads a file with no header, such as the machine's plain .dat log", () => {
    const dat = parsePunchTable([
      ["      12", "2026-12-18 09:00:05", "1", "1", "0", "0"],
      ["12", "2026-12-18 18:02:40", "1", "1", "0", "0"],
      ["31", "2026-12-18 09:30:00", "1", "1", "0", "0"],
    ]);
    expect(dat.headerFound).toBe(false);
    expect(dat.punches.map((p) => [p.id, p.date, p.time])).toEqual([
      ["12", "2026-12-18", "09:00"],
      ["12", "2026-12-18", "18:02"],
      ["31", "2026-12-18", "09:30"],
    ]);
    // The date and the time split into two cells by whitespace.
    const split = parsePunchTable([["12", "2026-12-18", "09:00:05", "1"], ["12", "2026-12-18", "18:00:00", "1"]]);
    expect(split.punches.map((p) => [p.id, p.date, p.time])).toEqual([
      ["12", "2026-12-18", "09:00"],
      ["12", "2026-12-18", "18:00"],
    ]);
  });

  it("reports rows it cannot read and still reads the rest", () => {
    const r = parsePunchTable([
      ["User ID", "Date/Time"],
      ["7", "2026-12-18 09:00"],
      ["", "2026-12-18 09:10"],
      ["8", "not a date"],
      ["", ""],
      ["9", "2026-12-18 10:00"],
    ]);
    expect(r.punches.map((p) => p.id)).toEqual(["7", "9"]);
    expect(r.problems).toEqual([
      { line: 3, reason: "No user id on this row" },
      { line: 4, reason: "Could not read the date and time (not a date)" },
    ]);
    expect(parsePunchTable([["hello", "world"], ["a", "b"]]).problems[0].reason).toContain("Could not find");
  });

  it("puts punches before the cutoff on the day before", () => {
    expect(attendanceDateOf("2026-12-19", "01:30", "04:00")).toBe("2026-12-18");
    expect(attendanceDateOf("2026-12-19", "04:00", "04:00")).toBe("2026-12-19");
    expect(attendanceDateOf("2026-12-19", "01:30", "00:00")).toBe("2026-12-19");
    expect(attendanceDateOf("2026-12-01", "02:00", "04:00")).toBe("2026-11-30");
  });
});

let owner: string;
const staffIds: Record<string, string> = {};
const preview = (rows: unknown[][], extra: object = {}, token = owner) =>
  api().post("/api/staff/attendance/import/preview").set(bearer(token)).send({ rows, ...extra });
const apply = (rows: unknown[][], extra: object = {}, token = owner) =>
  api().post("/api/staff/attendance/import/apply").set(bearer(token)).send({ rows, ...extra });
const month = async (m: string) => (await api().get(`/api/staff/attendance?month=${m}`).set(bearer(owner))).body as {
  staffId: string; date: string; status: string; overtimeHours: number; checkIn?: string; checkOut?: string;
}[];
const dayOf = async (name: string, date: string) => (await month(date.slice(0, 7))).find((a) => a.staffId === staffIds[name] && a.date === date);
const HEADER = ["User ID", "Name", "Date/Time"];

beforeAll(async () => {
  await createWorld();
  owner = await loginAdmin();
  const make = async (name: string, extra: object = {}) => {
    const res = await api().post("/api/staff").set(bearer(owner)).send({ name, mobile: "9876500000", baseSalary: 26000, ...extra });
    expect(res.status).toBe(201);
    staffIds[name] = res.body._id;
  };
  await make("Ravi", { biometricId: "7" });
  await make("Mani", { biometricId: "12" });
  await make("Priya"); // no machine id yet
  await make("Leaver", { biometricId: "40" });
});

describe("machine ids on staff", () => {
  it("are saved, kept unique (ignoring leading zeros), and can be cleared", async () => {
    const dup = await api().post("/api/staff").set(bearer(owner)).send({ name: "Copy", mobile: "9876500001", biometricId: "007" });
    expect(dup.status).toBe(409);
    expect(dup.body.message).toBe("Machine ID 007 is already used by Ravi");
    const bad = await api().post("/api/staff").set(bearer(owner)).send({ name: "Odd", mobile: "9876500001", biometricId: "a b!" });
    expect(bad.status).toBe(400);
    const moved = await api().put(`/api/staff/${staffIds.Priya}`).set(bearer(owner)).send({ biometricId: "12" });
    expect(moved.status).toBe(409);
    expect((await api().put(`/api/staff/${staffIds.Ravi}`).set(bearer(owner)).send({ biometricId: "7" })).status).toBe(200);
    const set = await api().put(`/api/staff/${staffIds.Priya}`).set(bearer(owner)).send({ biometricId: "21" });
    expect(set.body.biometricId).toBe("21");
    const cleared = await api().put(`/api/staff/${staffIds.Priya}`).set(bearer(owner)).send({ biometricId: "" });
    expect(cleared.body.biometricId).toBeUndefined();
  });
});

describe("importing a biometric machine's punches", () => {
  it("shows what it would do without saving, then makes check-in, check-out, status and overtime", async () => {
    const rows = [
      HEADER,
      ["7", "Ravi", "2026-12-14 09:00:10"],
      ["7", "Ravi", "2026-12-14 19:30:00"], // 10.5 h: a full day with 2.5 h overtime
      ["7", "Ravi", "2026-12-15 09:00:00"],
      ["7", "Ravi", "2026-12-15 09:02:00"], // a double tap, not a check-out
      ["7", "Ravi", "2026-12-16 10:00:00"],
      ["7", "Ravi", "2026-12-16 14:30:00"], // 4.5 h: a half day
      ["7", "Ravi", "2026-12-17 10:00:00"],
      ["7", "Ravi", "2026-12-17 12:00:00"], // 2 h: absent
      ["12", "Mani", "2026-12-14 08:30:00"],
      ["12", "Mani", "2026-12-14 12:00:00"],
      ["12", "Mani", "2026-12-14 12:45:00"], // a middle punch does not matter
      ["12", "Mani", "2026-12-14 17:00:00"],
    ];
    const p = await preview(rows);
    expect(p.status).toBe(200);
    expect(p.body).toMatchObject({
      applied: false,
      file: { punches: 12, from: "2026-12-14", to: "2026-12-17", headerFound: true },
      totals: { newDays: 5, updatedDays: 0, sameDays: 0, skippedDays: 0, linked: 0 },
      unmatched: [],
    });
    expect(p.body.people.find((x: { name: string }) => x.name === "Ravi")).toMatchObject({ machineId: "7", punches: 8, newDays: 4 });
    expect(await month("2026-12")).toEqual([]);

    const done = await apply(rows);
    expect(done.status).toBe(200);
    expect(done.body.applied).toBe(true);
    expect(await dayOf("Ravi", "2026-12-14")).toMatchObject({ status: "full", checkIn: "09:00", checkOut: "19:30", overtimeHours: 2.5 });
    expect(await dayOf("Ravi", "2026-12-15")).toMatchObject({ status: "full", checkIn: "09:00" });
    expect((await dayOf("Ravi", "2026-12-15"))!.checkOut ?? null).toBeNull();
    expect(await dayOf("Ravi", "2026-12-16")).toMatchObject({ status: "half", checkIn: "10:00", checkOut: "14:30", overtimeHours: 0 });
    expect(await dayOf("Ravi", "2026-12-17")).toMatchObject({ status: "absent", checkIn: "10:00", checkOut: "12:00" });
    expect(await dayOf("Mani", "2026-12-14")).toMatchObject({ status: "full", checkIn: "08:30", checkOut: "17:00", overtimeHours: 0.5 });

    // Importing the same file again changes nothing.
    const again = await apply(rows);
    expect(again.body.totals).toMatchObject({ newDays: 0, updatedDays: 0, sameDays: 5 });
    expect(await month("2026-12")).toHaveLength(5);
  });

  it("adds a later check-out to a day that only had a check-in, and keeps a day marked as leave", async () => {
    const more = await apply([
      HEADER,
      ["7", "Ravi", "2026-12-15 09:00:00"],
      ["7", "Ravi", "2026-12-15 17:45:00"],
    ]);
    expect(more.body.totals).toMatchObject({ newDays: 0, updatedDays: 1 });
    expect(await dayOf("Ravi", "2026-12-15")).toMatchObject({ status: "full", checkIn: "09:00", checkOut: "17:45", overtimeHours: 0.75 });

    await api().put("/api/staff/attendance").set(bearer(owner)).send({ staffId: staffIds.Mani, date: "2026-12-18", status: "leave", overtimeHours: 0 });
    const leave = await apply([HEADER, ["12", "Mani", "2026-12-18 09:00:00"], ["12", "Mani", "2026-12-18 18:00:00"]]);
    expect(leave.body.totals.updatedDays).toBe(1);
    expect(await dayOf("Mani", "2026-12-18")).toMatchObject({ status: "leave", checkIn: "09:00", checkOut: "18:00", overtimeHours: 0 });
  });

  it("counts a night shift's late scan to the day it began", async () => {
    await api().post("/api/staff").set(bearer(owner)).send({ name: "Nightcook", mobile: "9876500002", biometricId: "55" }).then((r) => {
      staffIds.Nightcook = r.body._id;
    });
    const rows = [
      HEADER,
      ["55", "Nightcook", "2026-12-10 22:00:00"],
      ["55", "Nightcook", "2026-12-11 06:30:00"], // after the cutoff: starts a new day...
    ];
    const defaultCutoff = await preview(rows);
    expect(defaultCutoff.body.totals.newDays).toBe(2);
    // ...so the cutoff is moved later for a shift that ends at half past six.
    const late = await apply(rows, { nightCutoff: "07:00" });
    expect(late.body.totals.newDays).toBe(1);
    expect(await dayOf("Nightcook", "2026-12-10")).toMatchObject({ status: "full", checkIn: "22:00", checkOut: "06:30", overtimeHours: 0.5 });
    expect((await apply(rows, { nightCutoff: "07:00" })).body.totals).toMatchObject({ newDays: 0, updatedDays: 0, sameDays: 1 });
    // A scan at 03:30 belongs to the evening before with the usual 04:00 cutoff.
    const quick = await apply([HEADER, ["55", "Nightcook", "2026-12-12 18:00:00"], ["55", "Nightcook", "2026-12-13 03:30:00"]]);
    expect(quick.body.totals.newDays).toBe(1);
    expect(await dayOf("Nightcook", "2026-12-12")).toMatchObject({ checkIn: "18:00", checkOut: "03:30", status: "full", overtimeHours: 1.5 });
  });

  it("lists machine ids it doesn't know, and links them to a staff member with the same name", async () => {
    const rows = [
      HEADER,
      ["21", "Priya", "2026-12-14 09:00:00"],
      ["21", "Priya", "2026-12-14 17:30:00"],
      ["99", "Stranger", "2026-12-14 09:00:00"],
      ["30", "mani", "2026-12-14 09:00:00"], // Mani already has id 12: a second id with the same name is not linked
    ];
    const seen = await preview(rows);
    expect(seen.body.unmatched).toEqual([
      { machineId: "99", name: "Stranger", punches: 1 },
      { machineId: "30", name: "mani", punches: 1 },
    ].sort((a, b) => b.punches - a.punches));
    expect(seen.body.totals.linked).toBe(1);
    expect(seen.body.people.find((x: { name: string }) => x.name === "Priya")).toMatchObject({ linkedByName: true, machineId: "21", newDays: 1 });
    // The preview links nothing.
    expect((await api().get(`/api/staff/${staffIds.Priya}`).set(bearer(owner))).body.biometricId).toBeUndefined();

    const off = await preview(rows, { linkByName: false });
    expect(off.body.people.find((x: { name: string }) => x.name === "Priya")).toBeUndefined();
    expect(off.body.unmatched.map((u: { machineId: string }) => u.machineId).sort()).toEqual(["21", "30", "99"]);

    const done = await apply(rows);
    expect(done.body.totals.linked).toBe(1);
    expect((await api().get(`/api/staff/${staffIds.Priya}`).set(bearer(owner))).body.biometricId).toBe("21");
    expect(await dayOf("Priya", "2026-12-14")).toMatchObject({ checkIn: "09:00", checkOut: "17:30" });
    // Next time the id is simply known.
    const next = await preview([HEADER, ["21", "Priya", "2026-12-19 09:00:00"]]);
    expect(next.body.people[0]).toMatchObject({ name: "Priya", linkedByName: false });
  });

  it("skips days of a paid month and days after someone left, and keeps going", async () => {
    // A paid payslip for Mani's November locks November.
    await api().put(`/api/staff/attendance`).set(bearer(owner)).send({ staffId: staffIds.Mani, date: "2026-11-03", status: "full", overtimeHours: 0 });
    const slip = await api().post("/api/staff/payslips").set(bearer(owner)).send({ staffId: staffIds.Mani, month: "2026-11" });
    expect((await api().post(`/api/staff/payslips/${slip.body._id}/pay`).set(bearer(owner)).send({ method: "cash" })).status).toBe(200);
    await api().put(`/api/staff/${staffIds.Leaver}`).set(bearer(owner)).send({ leftOn: "2026-12-05" });

    const rows = [
      HEADER,
      ["12", "Mani", "2026-11-05 09:00:00"],
      ["12", "Mani", "2026-11-05 18:00:00"],
      ["12", "Mani", "2026-12-20 09:00:00"],
      ["12", "Mani", "2026-12-20 18:00:00"],
      ["40", "Leaver", "2026-12-04 09:00:00"],
      ["40", "Leaver", "2026-12-04 18:00:00"],
      ["40", "Leaver", "2026-12-08 09:00:00"],
    ];
    const res = await apply(rows);
    expect(res.status).toBe(200);
    expect(res.body.totals).toMatchObject({ newDays: 2, skippedDays: 2 });
    expect(res.body.skipped).toEqual(
      expect.arrayContaining([
        { name: "Mani", date: "2026-11-05", reason: "The 2026-11 payslip is already paid" },
        { name: "Leaver", date: "2026-12-08", reason: "Left on 2026-12-05" },
      ])
    );
    expect(await dayOf("Mani", "2026-11-05")).toBeUndefined();
    expect(await dayOf("Mani", "2026-12-20")).toMatchObject({ checkIn: "09:00", checkOut: "18:00" });
    expect(await dayOf("Leaver", "2026-12-04")).toMatchObject({ checkIn: "09:00" });
  });

  it("is audited, and tells a file it can't read what is wrong", async () => {
    const { default: AuditLog } = await import("../src/models/AuditLog");
    const entry = await AuditLog.findOne({ action: "staff.attendance.import" }).sort({ createdAt: -1 });
    expect(entry!.summary).toMatch(/^Imported \d+ punches from the biometric machine \(2026-\d\d-\d\d to 2026-\d\d-\d\d\): \d+ days added, \d+ updated/);
    const bad = await preview([["hello", "world"], ["a", "b"]]);
    expect(bad.status).toBe(400);
    expect(bad.body.message).toContain("Could not find the user id and the date and time columns");
    expect((await preview([])).status).toBe(400);
    expect((await preview([HEADER], { nightCutoff: "25:00" })).status).toBe(400);
  });

  it("needs staff access", async () => {
    expect((await api().post("/api/staff/attendance/import/preview").send({ rows: [HEADER] })).status).toBe(401);
    expect((await preview([HEADER], {}, await loginChef())).status).toBe(403);
  });
});
