import { Router } from "express";

import { requireAuth, requireModule } from "../../middleware/auth";
import { backUpDays, downloadDay, listAudit, restoreDay, restoreFile } from "./audit.controller";

const auditRoutes = Router();

// Anyone with the Audit Log page may read it; saving and restoring need edit access. There is no delete route, on purpose.
auditRoutes.use(requireAuth("admin"), requireModule("audit"));
auditRoutes.get("/", listAudit);
auditRoutes.post("/backup", backUpDays);
auditRoutes.post("/restore", restoreFile);
auditRoutes.get("/days/:date/download", downloadDay);
auditRoutes.post("/days/:date/restore", restoreDay);

export default auditRoutes;
