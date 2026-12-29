import { Router } from "express";

import { requireAuth, requireModule } from "../../middleware/auth";
import * as c from "./staff.controller";

const staffRoutes = Router();
staffRoutes.use(requireAuth("admin"), requireModule("staff"));

staffRoutes.get("/", c.listStaff);
staffRoutes.post("/", c.createStaff);

staffRoutes.get("/attendance", c.listAttendance);
staffRoutes.put("/attendance", c.markAttendance);
staffRoutes.post("/attendance/clock", c.clock);
staffRoutes.post("/attendance/import/preview", c.previewPunchImport);
staffRoutes.post("/attendance/import/apply", c.applyPunchImport);
staffRoutes.delete("/attendance", c.removeAttendance);

staffRoutes.get("/adjustments", c.listAdjustments);
staffRoutes.post("/adjustments", c.createAdjustment);
staffRoutes.delete("/adjustments/:id", c.removeAdjustment);

staffRoutes.get("/payroll", c.payroll);
staffRoutes.post("/payslips", c.generatePayslip);
staffRoutes.post("/payslips/:id/pay", c.payPayslip);
staffRoutes.get("/payslips/:id/pdf", c.payslipPdf);
staffRoutes.delete("/payslips/:id", c.deletePayslip);

staffRoutes.get("/:id", c.getStaff);
staffRoutes.put("/:id", c.updateStaff);
staffRoutes.delete("/:id", c.deleteStaff);

export default staffRoutes;
