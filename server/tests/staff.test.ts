import { beforeAll, describe, expect, it } from "vitest";

import { computePayslip, dayThresholds, overtimeFromTimes, statusFromHours } from "../src/modules/staff/staff.payroll";
import { api, bearer, createWorld, loginAdmin } from "./fixtures";

let owner: string;
beforeAll(async () => {
  await createWorld();
  owner = await loginAdmin();
});

describe("overtime from the clock", () => {
  it("counts hours beyond the duty hours, half of them for a half day, and nothing for other statuses", () => {
    expect(overtimeFromTimes("full", "09:00", "19:30", 8)).toBe(2.5);
    expect(overtimeFromTimes("full", "09:00", "16:00", 8)).toBe(0);
    expect(overtimeFromTimes("half", "09:00", "15:00", 8)).toBe(2);
    expect(overtimeFromTimes("full", "22:00", "08:00", 8)).toBe(2); // past midnight
    expect(overtimeFromTimes("off", "09:00", "19:00", 8)).toBe(0);
  });
});

describe("status from the clock", () => {
  it("decides full, half or absent from the hours worked", () => {
    const r = { dutyHours: 8 };
    expect(statusFromHours(8.5, r)).toBe("full");
    expect(statusFromHours(5, r)).toBe("half");
    expect(statusFromHours(3.9, r)).toBe("absent");
    // The hours that count can be set per person.
    const custom = { dutyHours: 10, fullDayHours: 9, halfDayHours: 4 };
    expect(dayThresholds(custom)).toEqual({ full: 9, half: 4 });
    expect(statusFromHours(9, custom)).toBe("full");
    expect(statusFromHours(4, custom)).toBe("half");
    expect(statusFromHours(3, custom)).toBe("absent");
  });
});

describe("payroll maths", () => {
  const monthly = { salaryType: "monthly" as const, baseSalary: 26000, workingDaysPerMonth: 26, dutyHours: 8, overtimeRate: 0 };
  it("pays full, half and leave days, overtime at the hourly rate, and takes advances off", () => {
    const days = [
      ...Array.from({ length: 20 }, () => ({ status: "full" as const, overtimeHours: 0 })),
      { status: "half" as const, overtimeHours: 2 },
      { status: "leave" as const, overtimeHours: 0 },
      { status: "absent" as const, overtimeHours: 0 },
    ];
    const p = computePayslip(monthly, days, [
      { type: "advance", amount: 1000 },
      { type: "bonus", amount: 500 },
    ]);
    expect(p.payableDays).toBe(21.5);
    expect(p.earnedSalary).toBe(21500); // 1000 a day
    expect(p.overtimeRate).toBe(125); // 1000 / 8
    expect(p.overtimePay).toBe(250);
    expect(p.netPay).toBe(21500 + 250 + 500 - 1000);
  });
  it("pays overtime hours at the overtime percent, or at a fixed rate", () => {
    const days = [{ status: "full" as const, overtimeHours: 2 }];
    const p = computePayslip({ ...monthly, overtimePercent: 150 }, days, []);
    expect(p.overtimeRate).toBe(187.5); // 125 x 150%
    expect(p.overtimePay).toBe(375);
    expect(computePayslip({ ...monthly, overtimeRate: 200, overtimePercent: 150 }, days, []).overtimePay).toBe(400);
  });
  it("never pays a monthly salary above the salary, but a daily wage has no cap", () => {
    const many = Array.from({ length: 30 }, () => ({ status: "full" as const, overtimeHours: 0 }));
    expect(computePayslip(monthly, many, []).earnedSalary).toBe(26000);
    expect(computePayslip({ ...monthly, salaryType: "daily", baseSalary: 500 }, many, []).earnedSalary).toBe(15000);
  });
});

describe("check in and check out buttons", () => {
  it("stamp check-in once a day (the last check-out wins) and can be changed date wise", async () => {
    const created = await api().post("/api/staff").set(bearer(owner)).send({ name: "Mani", mobile: "9876500000", baseSalary: 9000 });
    const staffId = created.body._id;
    const out0 = await api().post("/api/staff/attendance/clock").set(bearer(owner)).send({ staffId, action: "out" });
    expect(out0.status).toBe(409);
    const inn = await api().post("/api/staff/attendance/clock").set(bearer(owner)).send({ staffId, action: "in" });
    expect(inn.status).toBe(200);
    expect(inn.body).toMatchObject({ status: "full" });
    expect(inn.body.checkIn).toMatch(/^\d\d:\d\d$/);
    expect((await api().post("/api/staff/attendance/clock").set(bearer(owner)).send({ staffId, action: "in" })).status).toBe(409);
    const out = await api().post("/api/staff/attendance/clock").set(bearer(owner)).send({ staffId, action: "out" });
    expect(out.body.checkOut).toMatch(/^\d\d:\d\d$/);
    // Checking out again just moves the check-out to the latest time.
    expect((await api().post("/api/staff/attendance/clock").set(bearer(owner)).send({ staffId, action: "out" })).status).toBe(200);
    // The date wise edit can still correct the times.
    const fixed = await api().put("/api/staff/attendance").set(bearer(owner)).send({ staffId, date: inn.body.date, status: "full", checkIn: "08:00", checkOut: "17:00" });
    expect(fixed.body).toMatchObject({ checkIn: "08:00", checkOut: "17:00" });
  });
});

describe("staff records, attendance and payslips", () => {
  it("manages a person, their days and a payslip", async () => {
    const created = await api().post("/api/staff").set(bearer(owner)).send({
      name: "Ravi", mobile: "9876543210", email: "ravi@example.com", designation: "Waiter",
      currentAddress: "12 MG Road", sameAddress: true, idProofType: "aadhaar", idProofNumber: "1234 5678 9012",
      salaryType: "monthly", baseSalary: 26000,
    });
    expect(created.status).toBe(201);
    expect(created.body.permanentAddress).toBe("12 MG Road");
    const id = created.body._id;

    const photo = "data:image/jpeg;base64,/9j/4AAQSkZJRg==";
    const more = await api().put(`/api/staff/${id}`).set(bearer(owner)).send({
      photo, education: "B.Com", workExperience: "3 years as a waiter", emergencyName: "Sita", emergencyRelation: "Wife", emergencyPhone: "9812345678",
    });
    expect(more.status).toBe(200);
    expect(more.body).toMatchObject({ photo, education: "B.Com", emergencyPhone: "9812345678" });
    expect((await api().put(`/api/staff/${id}`).set(bearer(owner)).send({ photo: "http://x/y.jpg" })).status).toBe(400);
    // A partial update leaves everything it does not mention alone.
    expect(more.body).toMatchObject({ baseSalary: 26000, salaryType: "monthly", active: true, workingDaysPerMonth: 26 });
    const cleared = await api().put(`/api/staff/${id}`).set(bearer(owner)).send({ photo: "" });
    expect(cleared.body.photo).toBeUndefined();

    const bad = await api().post("/api/staff").set(bearer(owner)).send({ name: "X", mobile: "abc" });
    expect(bad.status).toBe(400);

    for (const [date, status, overtimeHours] of [["2026-03-02", "full", 2], ["2026-03-03", "half", 0], ["2026-03-04", "full", 0]] as const) {
      const r = await api().put("/api/staff/attendance").set(bearer(owner)).send({ staffId: id, date, status, overtimeHours });
      expect(r.status).toBe(200);
    }
    const timed = await api().put("/api/staff/attendance").set(bearer(owner)).send({ staffId: id, date: "2026-03-06", status: "full", checkIn: "09:30", checkOut: "18:00" });
    expect(timed.body).toMatchObject({ checkIn: "09:30", checkOut: "18:00" });
    expect((await api().put("/api/staff/attendance").set(bearer(owner)).send({ staffId: id, date: "2026-03-06", status: "full", checkIn: "9:70" })).status).toBe(400);
    const untimed = await api().put("/api/staff/attendance").set(bearer(owner)).send({ staffId: id, date: "2026-03-06", status: "full" });
    expect(untimed.body.checkIn ?? null).toBeNull();
    await api().delete("/api/staff/attendance").query({ staffId: id, date: "2026-03-06" }).set(bearer(owner));
    // Changing a day replaces it; removing unmarks it.
    await api().put("/api/staff/attendance").set(bearer(owner)).send({ staffId: id, date: "2026-03-04", status: "absent" });
    const rm = await api().delete("/api/staff/attendance").query({ staffId: id, date: "2026-03-04" }).set(bearer(owner));
    expect(rm.status).toBe(204);
    const att = await api().get("/api/staff/attendance").query({ month: "2026-03" }).set(bearer(owner));
    expect(att.body).toHaveLength(2);

    await api().post("/api/staff/adjustments").set(bearer(owner)).send({ staffId: id, month: "2026-03", type: "advance", amount: 200 });

    const pr = await api().get("/api/staff/payroll").query({ month: "2026-03" }).set(bearer(owner));
    const row = pr.body.rows.find((x: { staffId: string }) => x.staffId === id);
    expect(row.figures.payableDays).toBe(1.5);
    expect(row.figures.netPay).toBe(1500 + 250 - 200);

    const slip = await api().post("/api/staff/payslips").set(bearer(owner)).send({ staffId: id, month: "2026-03" });
    expect(slip.status).toBe(201);
    const paid = await api().post(`/api/staff/payslips/${slip.body._id}/pay`).set(bearer(owner)).send({ method: "cash" });
    expect(paid.body.status).toBe("paid");

    // A paid month is locked, and a person with payslips can't be deleted.
    const locked = await api().put("/api/staff/attendance").set(bearer(owner)).send({ staffId: id, date: "2026-03-05", status: "full" });
    expect(locked.status).toBe(409);
    expect((await api().delete(`/api/staff/${id}`).set(bearer(owner))).status).toBe(409);

    const pdf = await api().get(`/api/staff/payslips/${slip.body._id}/pdf`).set(bearer(owner));
    expect(pdf.status).toBe(200);
    expect(pdf.headers["content-type"]).toContain("application/pdf");

    await api().delete(`/api/staff/payslips/${slip.body._id}`).set(bearer(owner));
    expect((await api().delete(`/api/staff/${id}`).set(bearer(owner))).status).toBe(204);
  });
});
