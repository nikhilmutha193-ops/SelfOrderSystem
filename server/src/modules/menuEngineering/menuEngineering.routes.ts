import { Router } from "express";

import { requireAuth, requireModule } from "../../middleware/auth";
import { getCustomizationOptions, getDishesByHour, getMenuEngineering } from "./menuEngineering.controller";

const menuEngineeringRoutes = Router();

menuEngineeringRoutes.get("/", requireAuth("admin"), requireModule("analytics"), getMenuEngineering);
menuEngineeringRoutes.get("/hourly", requireAuth("admin"), requireModule("analytics"), getDishesByHour);
menuEngineeringRoutes.get("/options", requireAuth("admin"), requireModule("analytics"), getCustomizationOptions);

export default menuEngineeringRoutes;
