import { Request, Response } from "express";

import { getContext } from "../../core/context";
import { parse } from "../../core/validate";
import { asyncHandler } from "../../middleware/errorHandler";
import { addMobileBody, codeParams, enabledBody, issueBody, masterKeyScopeBody, mobileParams, smsLimitsBody, smsSettingsBody, targetParams, testSendBody } from "./otp.schema";
import * as otp from "./otp.service";

export const listUsers = asyncHandler(async (req: Request, res: Response) => {
  res.json(await otp.listUsers(getContext(req)));
});

export const setEnabled = asyncHandler(async (req: Request, res: Response) => {
  const { enabled, mobile, name } = parse(enabledBody, req.body);
  res.json(await otp.setEnabled(getContext(req), parse(targetParams, req.params), enabled, mobile, name));
});

export const addMobile = asyncHandler(async (req: Request, res: Response) => {
  const { mobile, name } = parse(addMobileBody, req.body);
  res.status(201).json(await otp.addMobile(getContext(req), parse(targetParams, req.params), mobile, name));
});

export const removeMobile = asyncHandler(async (req: Request, res: Response) => {
  res.json(await otp.removeMobile(getContext(req), parse(mobileParams, req.params)));
});

export const issueCodes = asyncHandler(async (req: Request, res: Response) => {
  res.status(201).json(await otp.issueCodes(getContext(req), parse(targetParams, req.params), parse(issueBody, req.body)));
});

export const listCodes = asyncHandler(async (req: Request, res: Response) => {
  res.json(await otp.listCodes(getContext(req), parse(targetParams, req.params)));
});

export const testSend = asyncHandler(async (req: Request, res: Response) => {
  const { mobile, via } = parse(testSendBody, req.body);
  res.json(await otp.testSend(getContext(req), mobile, via));
});

export const masterKeyStatus = asyncHandler(async (req: Request, res: Response) => {
  res.json(await otp.getMasterKey(getContext(req)));
});

export const makeMasterKey = asyncHandler(async (req: Request, res: Response) => {
  res.status(201).json(await otp.makeMasterKey(getContext(req)));
});

export const setMasterKeyScope = asyncHandler(async (req: Request, res: Response) => {
  const { onlyWhenTextFails } = parse(masterKeyScopeBody, req.body);
  res.json(await otp.setMasterKeyScope(getContext(req), onlyWhenTextFails));
});

export const removeMasterKey = asyncHandler(async (req: Request, res: Response) => {
  res.json(await otp.removeMasterKey(getContext(req)));
});

export const revokeCode = asyncHandler(async (req: Request, res: Response) => {
  res.json(await otp.revokeCode(getContext(req), parse(codeParams, req.params).id));
});

export const smsSettings = asyncHandler(async (req: Request, res: Response) => {
  res.json(await otp.getSmsSettings(getContext(req)));
});

export const saveSmsSettings = asyncHandler(async (req: Request, res: Response) => {
  res.json(await otp.saveSmsSettings(getContext(req), parse(smsSettingsBody, req.body)));
});

export const removeSmsSettings = asyncHandler(async (req: Request, res: Response) => {
  res.json(await otp.removeSmsSettings(getContext(req)));
});

export const saveSmsLimits = asyncHandler(async (req: Request, res: Response) => {
  const input = parse(smsLimitsBody, req.body);
  const clean = Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined));
  res.json(await otp.saveSmsLimits(getContext(req), clean));
});

export const resetSmsLimits = asyncHandler(async (req: Request, res: Response) => {
  res.json(await otp.saveSmsLimits(getContext(req), null));
});

export const clearSmsCounters = asyncHandler(async (req: Request, res: Response) => {
  res.json(await otp.clearSmsCounters(getContext(req)));
});
