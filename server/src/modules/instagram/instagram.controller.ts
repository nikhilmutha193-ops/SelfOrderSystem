import { Request, Response } from "express";

import { getContext } from "../../core/context";
import { parse } from "../../core/validate";
import { asyncHandler } from "../../middleware/errorHandler";
import { profileBody, reelBody, reelParams, serpApiKeyBody, tokenBody, updateFeedSchema } from "./instagram.schema";
import * as instagram from "./instagram.service";

export const getInstagram = asyncHandler(async (req: Request, res: Response) => {
  res.json(await instagram.getInstagram(getContext(req)));
});

export const updateFeed = asyncHandler(async (req: Request, res: Response) => {
  res.json(await instagram.updateFeed(getContext(req), parse(updateFeedSchema, req.body)));
});

export const fetchNow = asyncHandler(async (req: Request, res: Response) => {
  res.json(await instagram.fetchNow(getContext(req)));
});

export const setReelHidden = asyncHandler(async (req: Request, res: Response) => {
  const { id } = parse(reelParams, req.params);
  const { hidden } = parse(reelBody, req.body);
  res.json(await instagram.setReelHidden(getContext(req), id, hidden));
});

export const updateProfile = asyncHandler(async (req: Request, res: Response) => {
  res.json(await instagram.updateProfile(getContext(req), parse(profileBody, req.body)));
});

export const connectToken = asyncHandler(async (req: Request, res: Response) => {
  const { token } = parse(tokenBody, req.body);
  res.json(await instagram.connectToken(getContext(req), token));
});

export const disconnectToken = asyncHandler(async (req: Request, res: Response) => {
  res.json(await instagram.disconnectToken(getContext(req)));
});

export const saveSerpApiKey = asyncHandler(async (req: Request, res: Response) => {
  const { key } = parse(serpApiKeyBody, req.body);
  res.json(await instagram.saveSerpApiKey(getContext(req), key));
});
