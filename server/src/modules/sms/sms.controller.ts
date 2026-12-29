import { Request, Response } from "express";

import { getContext } from "../../core/context";
import { parse } from "../../core/validate";
import { asyncHandler } from "../../middleware/errorHandler";
import { campaignTemplateBody, smsTextsBody, templateParams } from "./sms.schema";
import * as sms from "./sms.service";

export const getSmsTexts = asyncHandler(async (req: Request, res: Response) => {
  res.json(await sms.getSmsTexts(getContext(req)));
});

export const saveSmsTexts = asyncHandler(async (req: Request, res: Response) => {
  res.json(await sms.saveSmsTexts(getContext(req), parse(smsTextsBody, req.body)));
});

export const listCampaignTemplates = asyncHandler(async (req: Request, res: Response) => {
  res.json(await sms.listCampaignTemplates(getContext(req)));
});

export const createCampaignTemplate = asyncHandler(async (req: Request, res: Response) => {
  res.status(201).json(await sms.createCampaignTemplate(getContext(req), parse(campaignTemplateBody, req.body)));
});

export const updateCampaignTemplate = asyncHandler(async (req: Request, res: Response) => {
  const { id } = parse(templateParams, req.params);
  res.json(await sms.updateCampaignTemplate(getContext(req), id, parse(campaignTemplateBody, req.body)));
});

export const deleteCampaignTemplate = asyncHandler(async (req: Request, res: Response) => {
  const { id } = parse(templateParams, req.params);
  await sms.deleteCampaignTemplate(getContext(req), id);
  res.status(204).end();
});
