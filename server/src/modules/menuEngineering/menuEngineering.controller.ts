import { Request, Response } from "express";

import { getContext } from "../../core/context";
import { parse } from "../../core/validate";
import { asyncHandler } from "../../middleware/errorHandler";
import { menuEngineeringQuery } from "./menuEngineering.schema";
import * as service from "./menuEngineering.service";

export const getMenuEngineering = asyncHandler(async (req: Request, res: Response) => {
  res.json(await service.menuEngineering(getContext(req), parse(menuEngineeringQuery, req.query)));
});

export const getDishesByHour = asyncHandler(async (req: Request, res: Response) => {
  res.json(await service.dishesByHour(getContext(req), parse(menuEngineeringQuery, req.query)));
});

export const getCustomizationOptions = asyncHandler(async (req: Request, res: Response) => {
  res.json(await service.customizationOptions(getContext(req), parse(menuEngineeringQuery, req.query)));
});
