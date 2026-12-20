import { model, Schema, Types } from "mongoose";

export const ID_PROOF_TYPES = ["aadhaar", "pan", "voter", "driving", "passport", "other"] as const;
export type IdProofType = (typeof ID_PROOF_TYPES)[number];

export const SALARY_TYPES = ["monthly", "daily"] as const;
export type SalaryType = (typeof SALARY_TYPES)[number];

/** A person who works at the restaurant (a record for pay and attendance, not a login). */
export interface IStaff {
  _id: Types.ObjectId;
  restaurantId: Types.ObjectId;
  name: string;
  designation?: string;
  mobile: string;
  email?: string;
  currentAddress?: string;
  /** When true the permanent address is the current one (it is copied on save). */
  sameAddress: boolean;
  permanentAddress?: string;
  idProofType?: IdProofType;
  idProofNumber?: string;
  /** Small profile photo as a data URL; it is only ever returned by the signed-in staff API, never from the public bucket. */
  photo?: string;
  /** Work experience, in the person's words (years, earlier places). */
  workExperience?: string;
  /** Highest education. */
  education?: string;
  emergencyName?: string;
  emergencyRelation?: string;
  emergencyPhone?: string;
  /** The user id this person has on the biometric attendance machine, to match its punch file to them. */
  biometricId?: string;
  joiningDate?: string;
  /** Set when the person leaves; they stay on file for old payslips. */
  leftOn?: string;
  active: boolean;
  salaryType: SalaryType;
  /** Per month for `monthly`, per full day for `daily`. */
  baseSalary: number;
  /** Days a monthly salary is divided by to get one day's pay. */
  workingDaysPerMonth: number;
  /** Hours in a normal day; with the day's pay it gives the hourly rate. */
  dutyHours: number;
  /** Rupees per overtime hour; 0 means the normal hourly rate times `overtimePercent`. */
  overtimeRate: number;
  /** Work overtime hours out from check-in and check-out: hours worked beyond the day's duty hours. Off only when set to false. */
  autoOvertime?: boolean;
  /** Set the day's status (full, half or absent) from the hours between check-in and check-out. Off only when set to false. */
  autoStatus?: boolean;
  /** Hours worked that make a full day; 0 means the duty hours. */
  fullDayHours?: number;
  /** Hours worked that make a half day; 0 means half of a full day. */
  halfDayHours?: number;
  /** Overtime pays this percent of the normal rate (100 = same, 150 = one and a half times, 200 = double). */
  overtimePercent: number;
  notes?: string;
  createdAt: Date;
  updatedAt: Date;
}

const staffSchema = new Schema<IStaff>(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: "Restaurant", required: true, index: true },
    name: { type: String, required: true, trim: true, maxlength: 80 },
    designation: { type: String, trim: true, maxlength: 60 },
    mobile: { type: String, required: true, trim: true, maxlength: 20 },
    email: { type: String, trim: true, lowercase: true, maxlength: 120 },
    currentAddress: { type: String, trim: true, maxlength: 300 },
    sameAddress: { type: Boolean, default: false },
    permanentAddress: { type: String, trim: true, maxlength: 300 },
    idProofType: { type: String, enum: ID_PROOF_TYPES },
    idProofNumber: { type: String, trim: true, maxlength: 40 },
    photo: { type: String },
    workExperience: { type: String, trim: true, maxlength: 500 },
    education: { type: String, trim: true, maxlength: 200 },
    emergencyName: { type: String, trim: true, maxlength: 80 },
    emergencyRelation: { type: String, trim: true, maxlength: 40 },
    emergencyPhone: { type: String, trim: true, maxlength: 20 },
    biometricId: { type: String, trim: true, maxlength: 20 },
    joiningDate: { type: String },
    leftOn: { type: String },
    active: { type: Boolean, default: true },
    salaryType: { type: String, enum: SALARY_TYPES, default: "monthly" },
    baseSalary: { type: Number, default: 0, min: 0 },
    workingDaysPerMonth: { type: Number, default: 26, min: 1, max: 31 },
    dutyHours: { type: Number, default: 8, min: 1, max: 24 },
    overtimeRate: { type: Number, default: 0, min: 0 },
    autoOvertime: { type: Boolean, default: true },
    autoStatus: { type: Boolean, default: true },
    fullDayHours: { type: Number, default: 0, min: 0, max: 24 },
    halfDayHours: { type: Number, default: 0, min: 0, max: 24 },
    overtimePercent: { type: Number, default: 100, min: 0, max: 1000 },
    notes: { type: String, trim: true, maxlength: 500 },
  },
  { timestamps: true },
);
staffSchema.index({ restaurantId: 1, active: 1, name: 1 });

export const Staff = model<IStaff>("Staff", staffSchema);

export const ATTENDANCE_STATUSES = ["full", "half", "leave", "absent", "off"] as const;
export type AttendanceStatus = (typeof ATTENDANCE_STATUSES)[number];

/** One person's day: full day, half day, paid leave or absent, with any overtime. Removing it unmarks the day. */
export interface IStaffAttendance {
  _id: Types.ObjectId;
  restaurantId: Types.ObjectId;
  staffId: Types.ObjectId;
  /** Calendar day, YYYY-MM-DD. */
  date: string;
  status: AttendanceStatus;
  overtimeHours: number;
  /** Optional clock times, HH:mm; when both are set the hours worked can be shown (a check-out earlier than the check-in means past midnight). */
  checkIn?: string;
  checkOut?: string;
  note?: string;
}

const attendanceSchema = new Schema<IStaffAttendance>(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: "Restaurant", required: true, index: true },
    staffId: { type: Schema.Types.ObjectId, ref: "Staff", required: true },
    date: { type: String, required: true },
    status: { type: String, enum: ATTENDANCE_STATUSES, required: true },
    overtimeHours: { type: Number, default: 0, min: 0, max: 24 },
    checkIn: { type: String },
    checkOut: { type: String },
    note: { type: String, trim: true, maxlength: 200 },
  },
  { timestamps: true },
);
attendanceSchema.index({ restaurantId: 1, staffId: 1, date: 1 }, { unique: true });
attendanceSchema.index({ restaurantId: 1, date: 1 });

export const StaffAttendance = model<IStaffAttendance>("StaffAttendance", attendanceSchema);

export const ADJUSTMENT_TYPES = ["bonus", "allowance", "advance", "deduction"] as const;
export type AdjustmentType = (typeof ADJUSTMENT_TYPES)[number];

/** Money added to or taken off a month's pay: bonus and allowance add; advance and deduction subtract. */
export interface IStaffAdjustment {
  _id: Types.ObjectId;
  restaurantId: Types.ObjectId;
  staffId: Types.ObjectId;
  /** Pay month, YYYY-MM. */
  month: string;
  type: AdjustmentType;
  amount: number;
  note?: string;
  createdAt: Date;
}

const adjustmentSchema = new Schema<IStaffAdjustment>(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: "Restaurant", required: true, index: true },
    staffId: { type: Schema.Types.ObjectId, ref: "Staff", required: true },
    month: { type: String, required: true },
    type: { type: String, enum: ADJUSTMENT_TYPES, required: true },
    amount: { type: Number, required: true, min: 0.01 },
    note: { type: String, trim: true, maxlength: 200 },
  },
  { timestamps: true },
);
adjustmentSchema.index({ restaurantId: 1, staffId: 1, month: 1 });

export const StaffAdjustment = model<IStaffAdjustment>("StaffAdjustment", adjustmentSchema);

export interface IPayslipFigures {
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

export interface IStaffPayslip extends IPayslipFigures {
  _id: Types.ObjectId;
  restaurantId: Types.ObjectId;
  staffId: Types.ObjectId;
  month: string;
  /** Name, designation and mobile as they were when the slip was made. */
  staffName: string;
  designation?: string;
  mobile?: string;
  adjustments: { type: AdjustmentType; amount: number; note?: string }[];
  status: "draft" | "paid";
  paidOn?: string;
  paidMethod?: string;
  createdAt: Date;
  updatedAt: Date;
}

const num = { type: Number, default: 0 };
const payslipSchema = new Schema<IStaffPayslip>(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: "Restaurant", required: true, index: true },
    staffId: { type: Schema.Types.ObjectId, ref: "Staff", required: true },
    month: { type: String, required: true },
    staffName: { type: String, required: true },
    designation: String,
    mobile: String,
    salaryType: { type: String, enum: SALARY_TYPES, default: "monthly" },
    baseSalary: num,
    dayRate: num,
    overtimeRate: num,
    fullDays: num,
    halfDays: num,
    leaveDays: num,
    absentDays: num,
    payableDays: num,
    overtimeHours: num,
    overtimePercent: { type: Number, default: 100 },
    earnedSalary: num,
    overtimePay: num,
    bonus: num,
    allowance: num,
    advance: num,
    deduction: num,
    grossPay: num,
    totalDeductions: num,
    netPay: num,
    adjustments: {
      type: [{ type: { type: String }, amount: Number, note: String, _id: false }],
      default: [],
    },
    status: { type: String, enum: ["draft", "paid"], default: "draft" },
    paidOn: String,
    paidMethod: { type: String, trim: true, maxlength: 30 },
  },
  { timestamps: true },
);
payslipSchema.index({ restaurantId: 1, staffId: 1, month: 1 }, { unique: true });

export const StaffPayslip = model<IStaffPayslip>("StaffPayslip", payslipSchema);
