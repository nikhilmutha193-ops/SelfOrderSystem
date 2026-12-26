import { Request, Response } from "express";

import { getContext } from "../../core/context";
import { idempotencyKey, runIdempotent } from "../../core/idempotency";
import { parse } from "../../core/validate";
import { asyncHandler } from "../../middleware/errorHandler";
import { createPosOrderSchema, offlineOrderSchema, orderIdParams, tableIdParams } from "./pos.schema";
import * as pos from "./pos.service";
import { bookingParams, posBookingsQuery, posSeatSchema } from "../bookings/bookings.schema";
import { listForPos, seatFromPos } from "../bookings/bookings.service";

export const getMenu = asyncHandler(async (req: Request, res: Response) => {
  res.set("Cache-Control", "private, no-cache");
  res.json(await pos.getMenu(getContext(req)));
});

export const getFloor = asyncHandler(async (req: Request, res: Response) => {
  res.json(await pos.getFloor(getContext(req)));
});

export const syncOfflineOrder = asyncHandler(async (req: Request, res: Response) => {
  const input = parse(offlineOrderSchema, req.body);
  const ctx = getContext(req);
  const result = await runIdempotent(ctx, `offline-${input.clientId}`, "pos.offline", async () => ({
    status: 201,
    body: await pos.syncOfflineOrder(ctx, input),
  }));
  res.status(result.status).json(result.body);
});

export const createOrder = asyncHandler(async (req: Request, res: Response) => {
  const input = parse(createPosOrderSchema, req.body);
  const ctx = getContext(req);
  const result = await runIdempotent(ctx, idempotencyKey(req), "pos.order", async () => ({
    status: 201,
    body: await pos.createOrder(ctx, input),
  }));
  res.status(result.status).json(result.body);
});

export const releaseTable = asyncHandler(async (req: Request, res: Response) => {
  const { tableId } = parse(tableIdParams, req.params);
  res.json(await pos.releaseTable(getContext(req), tableId));
});

export const getAlerts = asyncHandler(async (req: Request, res: Response) => {
  res.set("Cache-Control", "no-store");
  res.json(await pos.getAlerts(getContext(req)));
});

export const getToday = asyncHandler(async (req: Request, res: Response) => {
  res.json(await pos.getToday(getContext(req)));
});

export const printBoth = asyncHandler(async (req: Request, res: Response) => {
  const { orderId } = parse(orderIdParams, req.params);
  res.json(await pos.printBoth(getContext(req), orderId));
});

export const markInvoicePrinted = asyncHandler(async (req: Request, res: Response) => {
  const { orderId } = parse(orderIdParams, req.params);
  res.json(await pos.markInvoicePrinted(getContext(req), orderId));
});

/** The POS Bookings list (Bookings → Settings → Show bookings in the POS). */
export const getBookings = asyncHandler(async (req: Request, res: Response) => {
  const { days } = parse(posBookingsQuery, req.query);
  res.json(await listForPos(getContext(req), days));
});

export const seatBooking = asyncHandler(async (req: Request, res: Response) => {
  const { id } = parse(bookingParams, req.params);
  const { tableId } = parse(posSeatSchema, req.body ?? {});
  res.json(await seatFromPos(getContext(req), id, tableId));
});
