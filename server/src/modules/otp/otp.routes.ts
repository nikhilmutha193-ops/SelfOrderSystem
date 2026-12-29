import { Router } from "express";

import { requireAuth, requireModule } from "../../middleware/auth";
import {
  addMobile,
  clearSmsCounters,
  resetSmsLimits,
  saveSmsLimits,
  issueCodes,
  listCodes,
  listUsers,
  makeMasterKey,
  masterKeyStatus,
  removeMasterKey,
  removeMobile,
  removeSmsSettings,
  saveSmsSettings,
  smsSettings,
  revokeCode,
  setEnabled,
  setMasterKeyScope,
  testSend,
} from "./otp.controller";

const otpRoutes = Router();

// Whoever has the Admin Users page manages who may sign in with codes and issues them (view to look, edit to change).
// The sign-in itself (`/api/auth/admin/otp`, `/api/auth/otp/login`) is public and lives with the other sign-in routes.
otpRoutes.use(requireAuth("admin"), requireModule("admins"));
otpRoutes.get("/users", listUsers);
otpRoutes.put("/users/:kind/:id/enabled", setEnabled);
otpRoutes.post("/users/:kind/:id/mobiles", addMobile);
otpRoutes.delete("/users/:kind/:id/mobiles/:contactId", removeMobile);
otpRoutes.get("/users/:kind/:id/codes", listCodes);
otpRoutes.post("/users/:kind/:id/codes", issueCodes);
otpRoutes.delete("/codes/:id", revokeCode);
// The master key is the owner's alone (checked in the service): the way past the second step when a text can't be sent.
otpRoutes.get("/master-key", masterKeyStatus);
// Owner only (checked in the service): one test message by WhatsApp or text, to see what Fast2SMS answers.
otpRoutes.post("/test-send", testSend);
otpRoutes.post("/master-key", makeMasterKey);
otpRoutes.put("/master-key", setMasterKeyScope);
otpRoutes.delete("/master-key", removeMasterKey);
// Owner only (checked in the service): the Fast2SMS key and WhatsApp OTP ID, kept sealed and never sent back.
otpRoutes.get("/sms-settings", smsSettings);
otpRoutes.put("/sms-settings", saveSmsSettings);
otpRoutes.delete("/sms-settings", removeSmsSettings);
// Owner only (checked in the service): how often codes and test messages may be sent, and clearing the counters.
otpRoutes.put("/sms-limits", saveSmsLimits);
otpRoutes.delete("/sms-limits", resetSmsLimits);
otpRoutes.post("/sms-limits/clear-counters", clearSmsCounters);

export default otpRoutes;
