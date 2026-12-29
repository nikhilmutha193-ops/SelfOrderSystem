import { Request, Response } from "express";

import { getContext } from "../../core/context";
import { parse } from "../../core/validate";
import { asyncHandler } from "../../middleware/errorHandler";
import { archiveBody, auditListQuery, dateParams, downloadQuery } from "./audit.schema";
import * as audit from "./audit.service";

export const listAudit = asyncHandler(async (req: Request, res: Response) => {
  res.json(await audit.listAudit(getContext(req), parse(auditListQuery, req.query)));
});

export const backUpDays = asyncHandler(async (req: Request, res: Response) => {
  res.json(await audit.backUpDays(getContext(req), parse(archiveBody, req.body)));
});

export const downloadDay = asyncHandler(async (req: Request, res: Response) => {
  const { date } = parse(dateParams, req.params);
  const { saved } = parse(downloadQuery, req.query);
  const { filename, json } = await audit.downloadDay(getContext(req), date, !!saved);
  res.setHeader("Content-Type", "application/json");
  res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
  res.send(json);
});

export const restoreFile = asyncHandler(async (req: Request, res: Response) => {
  res.json(await audit.restoreEntries(getContext(req), req.body));
});

export const restoreDay = asyncHandler(async (req: Request, res: Response) => {
  const { date } = parse(dateParams, req.params);
  res.json(await audit.restoreDay(getContext(req), date));
});
