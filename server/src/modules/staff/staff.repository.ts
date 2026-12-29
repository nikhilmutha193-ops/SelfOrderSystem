import { FilterQuery } from "mongoose";

import {
  IStaff,
  IStaffAdjustment,
  IStaffAttendance,
  IStaffPayslip,
  Staff,
  StaffAdjustment,
  StaffAttendance,
  StaffPayslip,
} from "../../models/Staff";

export class StaffRepository {
  constructor(private readonly restaurantId: string) {}

  private scoped<T>(filter: FilterQuery<T> = {}): FilterQuery<T> {
    return { ...filter, restaurantId: this.restaurantId } as FilterQuery<T>;
  }

  listStaff(active?: boolean) {
    const filter: FilterQuery<IStaff> = active === undefined ? {} : { active };
    return Staff.find(this.scoped(filter)).sort({ active: -1, name: 1 }).lean();
  }
  findStaff(id: string) {
    return Staff.findOne(this.scoped<IStaff>({ _id: id }));
  }
  createStaff(data: Record<string, unknown>) {
    return Staff.create({ ...data, restaurantId: this.restaurantId });
  }
  setBiometricId(id: string, biometricId: string) {
    return Staff.updateOne(this.scoped<IStaff>({ _id: id }), { $set: { biometricId } });
  }
  async deleteStaff(id: string) {
    const gone = await Staff.findOneAndDelete(this.scoped<IStaff>({ _id: id })).lean();
    if (gone) {
      await Promise.all([
        StaffAttendance.deleteMany(this.scoped<IStaffAttendance>({ staffId: id })),
        StaffAdjustment.deleteMany(this.scoped<IStaffAdjustment>({ staffId: id })),
      ]);
    }
    return gone;
  }

  attendanceForMonth(month: string) {
    return StaffAttendance.find(this.scoped<IStaffAttendance>({ date: { $regex: `^${month}-` } })).lean();
  }
  /** Every attendance row from one date to another (YYYY-MM-DD, both included). */
  attendanceBetween(from: string, to: string) {
    return StaffAttendance.find(this.scoped<IStaffAttendance>({ date: { $gte: from, $lte: to } })).lean();
  }
  attendanceFor(staffId: string, month: string) {
    return StaffAttendance.find(this.scoped<IStaffAttendance>({ staffId, date: { $regex: `^${month}-` } })).lean();
  }
  findAttendance(staffId: string, date: string) {
    return StaffAttendance.findOne(this.scoped<IStaffAttendance>({ staffId, date })).lean();
  }
  upsertAttendance(staffId: string, date: string, data: Record<string, unknown>) {
    return StaffAttendance.findOneAndUpdate(
      this.scoped<IStaffAttendance>({ staffId, date }),
      { $set: data, $setOnInsert: { restaurantId: this.restaurantId, staffId, date } },
      { upsert: true, new: true },
    ).lean();
  }
  removeAttendance(staffId: string, date: string) {
    return StaffAttendance.findOneAndDelete(this.scoped<IStaffAttendance>({ staffId, date })).lean();
  }

  adjustments(month: string, staffId?: string) {
    return StaffAdjustment.find(this.scoped<IStaffAdjustment>({ month, ...(staffId ? { staffId } : {}) }))
      .sort({ createdAt: 1 })
      .lean();
  }
  createAdjustment(data: Record<string, unknown>) {
    return StaffAdjustment.create({ ...data, restaurantId: this.restaurantId });
  }
  findAdjustment(id: string) {
    return StaffAdjustment.findOne(this.scoped<IStaffAdjustment>({ _id: id })).lean();
  }
  removeAdjustment(id: string) {
    return StaffAdjustment.findOneAndDelete(this.scoped<IStaffAdjustment>({ _id: id })).lean();
  }

  payslipsForMonth(month: string) {
    return StaffPayslip.find(this.scoped<IStaffPayslip>({ month })).lean();
  }
  payslipsOf(staffId: string) {
    return StaffPayslip.find(this.scoped<IStaffPayslip>({ staffId })).sort({ month: -1 }).lean();
  }
  findPayslipByStaffMonth(staffId: string, month: string) {
    return StaffPayslip.findOne(this.scoped<IStaffPayslip>({ staffId, month }));
  }
  findPayslip(id: string) {
    return StaffPayslip.findOne(this.scoped<IStaffPayslip>({ _id: id }));
  }
  createPayslip(data: Record<string, unknown>) {
    return StaffPayslip.create({ ...data, restaurantId: this.restaurantId });
  }
  async hasPayslips(staffId: string) {
    return (await StaffPayslip.countDocuments(this.scoped<IStaffPayslip>({ staffId }))) > 0;
  }
  async monthIsPaid(staffId: string, month: string) {
    return (await StaffPayslip.countDocuments(this.scoped<IStaffPayslip>({ staffId, month, status: "paid" }))) > 0;
  }
}
