import { Router } from "express";

import { requireAuth, requireModule } from "../../middleware/auth";
import {
  createCampaignTemplate,
  deleteCampaignTemplate,
  getSmsTexts,
  listCampaignTemplates,
  saveSmsTexts,
  updateCampaignTemplate,
} from "./sms.controller";

const smsRoutes = Router();

// The wording of the app's text messages (Restaurant Settings → Text messages): Settings view to read, edit to change.
// The Fast2SMS key and the sending limits stay owner only under /api/otp.
smsRoutes.use(requireAuth("admin"), requireModule("settings"));
smsRoutes.get("/texts", getSmsTexts);
smsRoutes.put("/texts", saveSmsTexts);
// Bulk SMS (campaign) templates are written here too; the Customers page only picks one to send.
smsRoutes.get("/campaign-templates", listCampaignTemplates);
smsRoutes.post("/campaign-templates", createCampaignTemplate);
smsRoutes.put("/campaign-templates/:id", updateCampaignTemplate);
smsRoutes.delete("/campaign-templates/:id", deleteCampaignTemplate);

export default smsRoutes;
