import { api } from "../../shared/api/client";

export type IdProofType = "aadhaar" | "pan" | "voter" | "driving" | "passport" | "other";
export type SalaryType = "monthly" | "daily";
export type AttendanceStatus = "full" | "half" | "leave" | "absent" | "off";
export type AdjustmentType = "bonus" | "allowance" | "advance" | "deduction";

export const ID_PROOF_LABELS: Record<IdProofType, string> = {
  aadhaar: "Aadhaar",
  pan: "PAN",
  voter: "Voter ID",
  driving: "Driving licence",
  passport: "Passport",
  other: "Other",
};

export const STATUS_LABELS: Record<AttendanceStatus, string> = {
  full: "Full day",
  half: "Half day",
  leave: "Paid leave",
  absent: "Absent",
  off: "Weekly off",
};

export const ADJUSTMENT_LABELS: Record<AdjustmentType, string> = {
  bonus: "Bonus",
  allowance: "Allowance",
  advance: "Advance taken",
  deduction: "Deduction",
};

export interface StaffMember {
  _id: string;
  name: string;
  designation?: string;
  mobile: string;
  email?: string;
  currentAddress?: string;
  sameAddress: boolean;
  permanentAddress?: string;
  idProofType?: IdProofType;
  idProofNumber?: string;
  photo?: string;
  workExperience?: string;
  education?: string;
  emergencyName?: string;
  emergencyRelation?: string;
  emergencyPhone?: string;
  /** This person's user id on the biometric attendance machine. */
  biometricId?: string;
  joiningDate?: string;
  leftOn?: string;
  active: boolean;
  salaryType: SalaryType;
  baseSalary: number;
  workingDaysPerMonth: number;
  dutyHours: number;
  overtimeRate: number;
  autoOvertime?: boolean;
  autoStatus?: boolean;
  fullDayHours?: number;
  halfDayHours?: number;
  overtimePercent: number;
  notes?: string;
}

export type StaffInput = Omit<StaffMember, "_id" | "leftOn">;

export interface AttendanceRow {
  _id: string;
  staffId: string;
  date: string;
  status: AttendanceStatus;
  overtimeHours: number;
  checkIn?: string | null;
  checkOut?: string | null;
  note?: string;
}

export interface Adjustment {
  _id: string;
  staffId: string;
  month: string;
  type: AdjustmentType;
  amount: number;
  note?: string;
}

export interface PayFigures {
  salaryType: SalaryType;
  baseSalary: number;
  dayRate: number;
  overtimeRate: number;
  fullDays: number;
  halfDays: number;
  leaveDays: number;
  absentDays: number;
  payableDays: number;
  overtimeHours: number;
  overtimePercent: number;
  earnedSalary: number;
  overtimePay: number;
  bonus: number;
  allowance: number;
  advance: number;
  deduction: number;
  grossPay: number;
  totalDeductions: number;
  netPay: number;
}

export interface PayrollRow {
  staffId: string;
  name: string;
  designation?: string;
  active: boolean;
  figures: PayFigures;
  payslipId: string | null;
  status: "none" | "draft" | "paid";
}

export interface Payroll {
  month: string;
  rows: PayrollRow[];
  totals: { netPay: number; overtimePay: number };
}

export interface PunchImportPerson {
  staffId: string;
  name: string;
  machineId: string;
  punches: number;
  newDays: number;
  updatedDays: number;
  sameDays: number;
  skippedDays: number;
  linkedByName: boolean;
}

export interface PunchImportResult {
  applied: boolean;
  file: { punches: number; from: string; to: string; headerFound: boolean };
  people: PunchImportPerson[];
  unmatched: { machineId: string; name?: string; punches: number }[];
  skipped: { name: string; date: string; reason: string }[];
  totals: { newDays: number; updatedDays: number; sameDays: number; skippedDays: number; linked: number };
  problems: { line: number; reason: string }[];
  problemCount: number;
}

export interface PunchImportOptions {
  rows: (string | number | boolean | null)[][];
  nightCutoff: string;
  linkByName: boolean;
}

export const staffApi = {
  list: () => api.get<StaffMember[]>("/staff").then((r) => r.data),
  create: (input: StaffInput) => api.post<StaffMember>("/staff", input).then((r) => r.data),
  update: (id: string, input: Partial<StaffInput> & { leftOn?: string | null }) =>
    api.put<StaffMember>(`/staff/${id}`, input).then((r) => r.data),
  remove: (id: string) => api.delete(`/staff/${id}`).then((r) => r.data),

  attendance: (month: string) =>
    api.get<AttendanceRow[]>("/staff/attendance", { params: { month } }).then((r) => r.data),
  mark: (input: { staffId: string; date: string; status: AttendanceStatus; overtimeHours: number; checkIn?: string; checkOut?: string; note?: string }) =>
    api.put<AttendanceRow>("/staff/attendance", input).then((r) => r.data),
  clock: (staffId: string, action: "in" | "out") =>
    api.post<AttendanceRow>("/staff/attendance/clock", { staffId, action }).then((r) => r.data),
  importPunches: (mode: "preview" | "apply", options: PunchImportOptions) =>
    api.post<PunchImportResult>(`/staff/attendance/import/${mode}`, options).then((r) => r.data),
  unmark: (staffId: string, date: string) =>
    api.delete("/staff/attendance", { params: { staffId, date } }).then((r) => r.data),

  adjustments: (month: string) =>
    api.get<Adjustment[]>("/staff/adjustments", { params: { month } }).then((r) => r.data),
  addAdjustment: (input: { staffId: string; month: string; type: AdjustmentType; amount: number; note?: string }) =>
    api.post<Adjustment>("/staff/adjustments", input).then((r) => r.data),
  removeAdjustment: (id: string) => api.delete(`/staff/adjustments/${id}`).then((r) => r.data),

  payroll: (month: string) => api.get<Payroll>("/staff/payroll", { params: { month } }).then((r) => r.data),
  makePayslip: (staffId: string, month: string) =>
    api.post("/staff/payslips", { staffId, month }).then((r) => r.data),
  payPayslip: (id: string, method?: string) =>
    api.post(`/staff/payslips/${id}/pay`, { method }).then((r) => r.data),
  deletePayslip: (id: string) => api.delete(`/staff/payslips/${id}`).then((r) => r.data),
  payslipPdf: (id: string) =>
    api.get<Blob>(`/staff/payslips/${id}/pdf`, { responseType: "blob" }).then((r) => r.data),
};
