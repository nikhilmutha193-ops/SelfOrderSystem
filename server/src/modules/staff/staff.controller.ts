import { Request, Response } from "express";

import { getContext } from "../../core/context";
import { parse } from "../../core/validate";
import { asyncHandler } from "../../middleware/errorHandler";
import Restaurant from "../../models/Restaurant";
import { HttpError } from "../../utils/httpError";
import { streamPayslipPdf } from "./staff.pdf";
import * as s from "./staff.schema";
import * as staff from "./staff.service";

export const listStaff = asyncHandler(async (req: Request, res: Response) => {
  const q = parse(s.listStaffQuery, req.query);
  res.json(await staff.listStaff(getContext(req), q.active === undefined ? undefined : q.active === "true"));
});
export const getStaff = asyncHandler(async (req: Request, res: Response) => {
  res.json(await staff.getStaff(getContext(req), parse(s.idParams, req.params).id));
});
export const createStaff = asyncHandler(async (req: Request, res: Response) => {
  res.status(201).json(await staff.createStaff(getContext(req), parse(s.createStaffSchema, req.body)));
});
export const updateStaff = asyncHandler(async (req: Request, res: Response) => {
  res.json(await staff.updateStaff(getContext(req), parse(s.idParams, req.params).id, parse(s.updateStaffSchema, req.body)));
});
export const deleteStaff = asyncHandler(async (req: Request, res: Response) => {
  await staff.deleteStaff(getContext(req), parse(s.idParams, req.params).id);
  res.status(204).end();
});

export const listAttendance = asyncHandler(async (req: Request, res: Response) => {
  res.json(await staff.listAttendance(getContext(req), parse(s.attendanceQuery, req.query).month));
});
export const markAttendance = asyncHandler(async (req: Request, res: Response) => {
  res.json(await staff.markAttendance(getContext(req), parse(s.markAttendanceSchema, req.body)));
});
export const clock = asyncHandler(async (req: Request, res: Response) => {
  const b = parse(s.clockSchema, req.body);
  res.json(await staff.clock(getContext(req), b.staffId, b.action));
});
export const previewPunchImport = asyncHandler(async (req: Request, res: Response) => {
  res.json(await staff.previewPunchImport(getContext(req), parse(s.punchImportSchema, req.body)));
});
export const applyPunchImport = asyncHandler(async (req: Request, res: Response) => {
  res.json(await staff.applyPunchImport(getContext(req), parse(s.punchImportSchema, req.body)));
});
export const removeAttendance = asyncHandler(async (req: Request, res: Response) => {
  const q = parse(s.removeAttendanceQuery, req.query);
  await staff.removeAttendance(getContext(req), q.staffId, q.date);
  res.status(204).end();
});

export const listAdjustments = asyncHandler(async (req: Request, res: Response) => {
  const q = parse(s.adjustmentsQuery, req.query);
  res.json(await staff.listAdjustments(getContext(req), q.month, q.staffId));
});
export const createAdjustment = asyncHandler(async (req: Request, res: Response) => {
  res.status(201).json(await staff.createAdjustment(getContext(req), parse(s.createAdjustmentSchema, req.body)));
});
export const removeAdjustment = asyncHandler(async (req: Request, res: Response) => {
  await staff.removeAdjustment(getContext(req), parse(s.recordParams, req.params).id);
  res.status(204).end();
});

export const payroll = asyncHandler(async (req: Request, res: Response) => {
  res.json(await staff.payroll(getContext(req), parse(s.payrollQuery, req.query).month));
});
export const generatePayslip = asyncHandler(async (req: Request, res: Response) => {
  const b = parse(s.generatePayslipSchema, req.body);
  res.status(201).json(await staff.generatePayslip(getContext(req), b.staffId, b.month));
});
export const payPayslip = asyncHandler(async (req: Request, res: Response) => {
  res.json(await staff.markPayslipPaid(getContext(req), parse(s.recordParams, req.params).id, parse(s.markPaidSchema, req.body)));
});
export const deletePayslip = asyncHandler(async (req: Request, res: Response) => {
  await staff.deletePayslip(getContext(req), parse(s.recordParams, req.params).id);
  res.status(204).end();
});
export const payslipPdf = asyncHandler(async (req: Request, res: Response) => {
  const ctx = getContext(req);
  const slip = await staff.getPayslip(ctx, parse(s.recordParams, req.params).id);
  const restaurant = await Restaurant.findById(ctx.restaurantId).select("name").lean();
  if (!restaurant) throw new HttpError(404, "Restaurant not found");
  streamPayslipPdf(res, slip, restaurant.name);
});
