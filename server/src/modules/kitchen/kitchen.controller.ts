import { Request, Response } from "express";

import { getContext } from "../../core/context";
import { parse } from "../../core/validate";
import { asyncHandler } from "../../middleware/errorHandler";
import { streamKotPdf } from "../../utils/pdf";
import { itemIdParams, orderIdParams } from "../orders/orders.schema";
import { kotPdfParams, kotPdfQuery, kotQueueQuery, plateBody, reprintBody, setPriorityBody } from "./kitchen.schema";
import * as kitchenService from "./kitchen.service";

export const getKotQueue = asyncHandler(async (req: Request, res: Response) => {
  const { tableId, stationId } = parse(kotQueueQuery, req.query);
  res.json(await kitchenService.getKotQueue(getContext(req), tableId, stationId));
});

export const setOrderPriority = asyncHandler(async (req: Request, res: Response) => {
  const { orderId } = parse(orderIdParams, req.params);
  const { priority, token } = parse(setPriorityBody, req.body);
  res.json(await kitchenService.setOrderPriority(getContext(req), orderId, priority, token));
});

export const printKot = asyncHandler(async (req: Request, res: Response) => {
  const { orderId } = parse(orderIdParams, req.params);
  res.json(await kitchenService.printKot(getContext(req), orderId));
});

export const reprintKot = asyncHandler(async (req: Request, res: Response) => {
  const { orderId, round } = parse(kotPdfParams, req.params);
  const { itemId } = parse(reprintBody, req.body ?? {});
  res.json(await kitchenService.reprintKot(getContext(req), orderId, round, itemId));
});

export const getKotPdf = asyncHandler(async (req: Request, res: Response) => {
  const { orderId, round } = parse(kotPdfParams, req.params);
  const { itemId } = parse(kotPdfQuery, req.query);
  await streamKotPdf(res, await kitchenService.getKotPdfData(getContext(req), orderId, round, itemId));
});

export const startPreparingItem = asyncHandler(async (req: Request, res: Response) => {
  const { itemId } = parse(itemIdParams, req.params);
  const { quantity } = parse(plateBody, req.body ?? {});
  res.json(await kitchenService.startPreparingItem(getContext(req), itemId, quantity));
});

export const markItemReady = asyncHandler(async (req: Request, res: Response) => {
  const { itemId } = parse(itemIdParams, req.params);
  const { quantity } = parse(plateBody, req.body ?? {});
  res.json(await kitchenService.markItemReady(getContext(req), itemId, quantity));
});

export const serveOrderItem = asyncHandler(async (req: Request, res: Response) => {
  const { itemId } = parse(itemIdParams, req.params);
  const { quantity } = parse(plateBody, req.body ?? {});
  res.json(await kitchenService.serveOrderItem(getContext(req), itemId, quantity));
});
