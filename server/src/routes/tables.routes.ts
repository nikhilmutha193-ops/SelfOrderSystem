import { Router } from "express";

import {
  createTable,
  deleteTable,
  getOwnTable,
  getQrLocation,
  getTableLoginSettings,
  listAvailableTables,
  listCaptains,
  listTables,
  releaseOwnTableSession,
  releaseTable,
  setTableCaptain,
  setTableNotifyStaff,
  setTableStatus,
  updateTable,
  updateQrLocation,
  updateTableLoginSettings,
} from "../controllers/tables.controller";
import { requireAuth, requireModule } from "../middleware/auth";

const router = Router();

router.get("/available", listAvailableTables);
// Guest self-service: end my own not-yet-ordered table session (e.g. "Change table"/"Back").
router.get("/session", requireAuth("table"), getOwnTable);
router.patch("/session/release", requireAuth("table"), releaseOwnTableSession);

router.get("/", requireAuth("admin"), requireModule("tables"), listTables);
router.get("/captains", requireAuth("admin"), requireModule("tables"), listCaptains);
// Registered before the "/:id" routes below, so "settings" is never matched as a table id.
router.get("/settings", requireAuth("admin"), requireModule("tables"), getTableLoginSettings);
router.put("/settings", requireAuth("admin"), requireModule("tables"), updateTableLoginSettings);
router.get("/qr-location", requireAuth("admin"), requireModule("tables"), getQrLocation);
router.put("/qr-location", requireAuth("admin"), requireModule("tables"), updateQrLocation);
router.put("/:id/captain", requireAuth("admin"), requireModule("tables"), setTableCaptain);
router.put("/:id/notify-staff", requireAuth("admin"), requireModule("tables"), setTableNotifyStaff);
router.post("/", requireAuth("admin"), requireModule("tables"), createTable);
router.put("/:id", requireAuth("admin"), requireModule("tables"), updateTable);
router.patch("/:id/release", requireAuth("admin"), requireModule("tables"), releaseTable);
router.patch("/:id/status", requireAuth("admin"), requireModule("tables"), setTableStatus);
router.delete("/:id", requireAuth("admin"), requireModule("tables"), deleteTable);

export default router;
