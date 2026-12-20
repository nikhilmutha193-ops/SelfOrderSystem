import { Request, Response } from "express";

import { getContext } from "../../core/context";
import { idempotencyKey, runIdempotent } from "../../core/idempotency";
import { parse } from "../../core/validate";
import { asyncHandler } from "../../middleware/errorHandler";
import { HttpError } from "../../utils/httpError";
import { streamInvoicePdf, streamOrdersReportPdf } from "../../utils/pdf";
import { enqueueBill } from "../printing/printing.service";
import * as billing from "./orders.billing";
import * as operations from "./orders.operations";
import * as proof from "./orders.proof";
import { buildOrdersCsv, buildOrdersPdfData, listInvoices, reportFilename } from "./orders.report";
import {
  addItemsSchema,
  applyCouponSchema,
  cancelItemSchema,
  cancelOrderSchema,
  generateBillSchema,
  invoiceRegisterQuery,
  itemIdParams,
  adjustmentSchema,
  manualDiscountSchema,
  mergeSchema,
  orderFilterQuery,
  orderIdParams,
  packedSchema,
  complimentarySchema,
  reasonSchema,
  extraChargeSchema,
  serviceChargeSchema,
  settleSchema,
  splitSchema,
  startCounterSchema,
  startDeliverySchema,
  startDineInSchema,
  startTakeawaySchema,
  transferSchema,
  updateOrderCustomerSchema,
} from "./orders.schema";
import * as ordersService from "./orders.service";

function created<T>(req: Request, res: Response, scope: string, work: () => Promise<T>) {
  return runIdempotent(getContext(req), idempotencyKey(req), scope, async () => ({
    status: 201,
    body: await work(),
  })).then((result) => res.status(result.status).json(result.body));
}

export const startDineInOrder = asyncHandler(async (req: Request, res: Response) => {
  const input = parse(startDineInSchema, req.body);
  await created(req, res, "orders.dine-in", () => ordersService.startDineInOrder(getContext(req), input));
});

export const startDeliveryOrder = asyncHandler(async (req: Request, res: Response) => {
  const input = parse(startDeliverySchema, req.body);
  await created(req, res, "orders.delivery", () => ordersService.startDeliveryOrder(getContext(req), input));
});

export const startTakeawayOrder = asyncHandler(async (req: Request, res: Response) => {
  const input = parse(startTakeawaySchema, req.body);
  await created(req, res, "orders.takeaway", () => ordersService.startTakeawayOrder(getContext(req), input));
});

export const startCounterOrder = asyncHandler(async (req: Request, res: Response) => {
  const input = parse(startCounterSchema, req.body);
  await created(req, res, "orders.counter", () => ordersService.startCounterOrder(getContext(req), input));
});

export const updateOrderCustomer = asyncHandler(async (req: Request, res: Response) => {
  const { orderId } = parse(orderIdParams, req.params);
  const input = parse(updateOrderCustomerSchema, req.body);
  res.json(await ordersService.updateOrderCustomer(getContext(req), orderId, input));
});

export const addOrderItems = asyncHandler(async (req: Request, res: Response) => {
  const { orderId } = parse(orderIdParams, req.params);
  const input = parse(addItemsSchema, req.body);
  await created(req, res, `orders.items.${orderId}`, () =>
    ordersService.addOrderItems(getContext(req), orderId, input)
  );
});

export const cancelOrderItem = asyncHandler(async (req: Request, res: Response) => {
  const { itemId } = parse(itemIdParams, req.params);
  const input = parse(cancelItemSchema, req.body);
  res.json(await ordersService.cancelOrderItem(getContext(req), itemId, input));
});

export const listOrders = asyncHandler(async (req: Request, res: Response) => {
  const query = parse(orderFilterQuery, req.query);
  res.json(await ordersService.listOrders(getContext(req), query));
});

export const archiveOrders = asyncHandler(async (req: Request, res: Response) => {
  const query = parse(orderFilterQuery, req.query);
  res.json(await ordersService.archiveOrders(getContext(req), query));
});

export const listInvoiceRegister = asyncHandler(async (req: Request, res: Response) => {
  const query = parse(invoiceRegisterQuery, req.query);
  res.json(await listInvoices(getContext(req), query));
});

export const exportOrdersCsv = asyncHandler(async (req: Request, res: Response) => {
  const query = parse(orderFilterQuery, req.query);
  const csv = await buildOrdersCsv(getContext(req), query);
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="${reportFilename(query, "csv")}"`);
  res.send(csv);
});

export const exportOrdersPdf = asyncHandler(async (req: Request, res: Response) => {
  const query = parse(orderFilterQuery, req.query);
  await streamOrdersReportPdf(res, await buildOrdersPdfData(getContext(req), query));
});

export const listMyOrders = asyncHandler(async (req: Request, res: Response) => {
  // A live status list: never answer from a browser or proxy cache.
  res.set("Cache-Control", "no-store");
  res.json(await ordersService.listMyOrders(getContext(req)));
});

export const getOrder = asyncHandler(async (req: Request, res: Response) => {
  const { orderId } = parse(orderIdParams, req.params);
  res.json(await ordersService.getOrder(getContext(req), orderId));
});

export const getInvoice = asyncHandler(async (req: Request, res: Response) => {
  const { orderId } = parse(orderIdParams, req.params);
  res.json(await ordersService.getInvoice(getContext(req), orderId));
});

export const getInvoicePdf = asyncHandler(async (req: Request, res: Response) => {
  const { orderId } = parse(orderIdParams, req.params);
  await streamInvoicePdf(res, await ordersService.getInvoicePdfData(getContext(req), orderId));
});

export const listOrderCoupons = asyncHandler(async (req: Request, res: Response) => {
  const { orderId } = parse(orderIdParams, req.params);
  res.json(await ordersService.listOrderCoupons(getContext(req), orderId));
});

export const applyCoupon = asyncHandler(async (req: Request, res: Response) => {
  const { orderId } = parse(orderIdParams, req.params);
  const { code } = parse(applyCouponSchema, req.body);
  res.json(await ordersService.applyCoupon(getContext(req), orderId, code));
});

export const removeCoupon = asyncHandler(async (req: Request, res: Response) => {
  const { orderId } = parse(orderIdParams, req.params);
  res.json(await ordersService.removeCoupon(getContext(req), orderId));
});

export const generateBill = asyncHandler(async (req: Request, res: Response) => {
  const { orderId } = parse(orderIdParams, req.params);
  const input = parse(generateBillSchema, req.body);
  res.json(await billing.generateBill(getContext(req), orderId, input));
});

export const reopenBill = asyncHandler(async (req: Request, res: Response) => {
  const { orderId } = parse(orderIdParams, req.params);
  const { reason } = parse(reasonSchema, req.body);
  res.json(await billing.reopenBill(getContext(req), orderId, reason));
});

export const voidBill = asyncHandler(async (req: Request, res: Response) => {
  const { orderId } = parse(orderIdParams, req.params);
  const { reason } = parse(reasonSchema, req.body);
  res.json(await billing.voidBill(getContext(req), orderId, reason));
});

export const payOrder = asyncHandler(async (req: Request, res: Response) => {
  const { orderId } = parse(orderIdParams, req.params);
  const input = parse(settleSchema, req.body);
  // Payments taken on the Settle screen need proof of a UPI payment (see settleOrder).
  res.json(await billing.settleOrder(getContext(req), orderId, input));
});

export const payAtCounter = asyncHandler(async (req: Request, res: Response) => {
  const { orderId } = parse(orderIdParams, req.params);
  res.json(await operations.requestCounterPayment(getContext(req), orderId));
});

export const uploadPaymentProof = asyncHandler(async (req: Request, res: Response) => {
  const { orderId } = parse(orderIdParams, req.params);
  res.status(201).json(await proof.savePaymentProof(getContext(req), orderId, req.file));
});

export const getPaymentProof = asyncHandler(async (req: Request, res: Response) => {
  const { orderId } = parse(orderIdParams, req.params);
  const { data, type } = await proof.readPaymentProof(getContext(req), orderId, String(req.params.name ?? ""));
  res.setHeader("Content-Type", type);
  res.setHeader("Cache-Control", "private, max-age=300");
  res.send(data);
});

export const cancelOrder = asyncHandler(async (req: Request, res: Response) => {
  const { orderId } = parse(orderIdParams, req.params);
  const { reason } = parse(cancelOrderSchema, req.body);
  res.json(await billing.cancelOrder(getContext(req), orderId, reason));
});

export const printBill = asyncHandler(async (req: Request, res: Response) => {
  const { orderId } = parse(orderIdParams, req.params);
  const ctx = getContext(req);
  const order = await ordersService.getOwnedOrder(ctx, orderId);
  const queued = await enqueueBill(ctx.restaurantId, order._id);
  if (queued === 0) throw new HttpError(409, "No printer is set up to print bills");
  res.json({ queued });
});

export const splitOrder = asyncHandler(async (req: Request, res: Response) => {
  const { orderId } = parse(orderIdParams, req.params);
  const input = parse(splitSchema, req.body);
  res.status(201).json(await operations.splitOrder(getContext(req), orderId, input));
});

export const mergeOrder = asyncHandler(async (req: Request, res: Response) => {
  const { orderId } = parse(orderIdParams, req.params);
  const { intoOrderId } = parse(mergeSchema, req.body);
  res.json(await operations.mergeOrders(getContext(req), orderId, intoOrderId));
});

export const transferOrder = asyncHandler(async (req: Request, res: Response) => {
  const { orderId } = parse(orderIdParams, req.params);
  const { tableId } = parse(transferSchema, req.body);
  res.json(await operations.transferOrder(getContext(req), orderId, tableId));
});

export const setDiscount = asyncHandler(async (req: Request, res: Response) => {
  const { orderId } = parse(orderIdParams, req.params);
  const input = parse(manualDiscountSchema, req.body);
  res.json(await operations.setManualDiscount(getContext(req), orderId, input));
});

export const setAdjustment = asyncHandler(async (req: Request, res: Response) => {
  const { orderId } = parse(orderIdParams, req.params);
  const input = parse(adjustmentSchema, req.body);
  res.json(await operations.setAdjustment(getContext(req), orderId, input));
});

export const removeAdjustment = asyncHandler(async (req: Request, res: Response) => {
  const { orderId } = parse(orderIdParams, req.params);
  res.json(await operations.removeAdjustment(getContext(req), orderId));
});

export const removeDiscount = asyncHandler(async (req: Request, res: Response) => {
  const { orderId } = parse(orderIdParams, req.params);
  res.json(await operations.removeManualDiscount(getContext(req), orderId));
});

export const setServiceCharge = asyncHandler(async (req: Request, res: Response) => {
  const { orderId } = parse(orderIdParams, req.params);
  const { waived } = parse(serviceChargeSchema, req.body);
  res.json(await operations.setServiceCharge(getContext(req), orderId, waived));
});

export const setPackagingWaived = asyncHandler(async (req: Request, res: Response) => {
  const { orderId } = parse(orderIdParams, req.params);
  const { waived } = parse(serviceChargeSchema, req.body);
  res.json(await operations.setPackagingWaived(getContext(req), orderId, waived));
});

export const setExtraCharge = asyncHandler(async (req: Request, res: Response) => {
  const { orderId } = parse(orderIdParams, req.params);
  const { key, applied } = parse(extraChargeSchema, req.body);
  res.json(await operations.setExtraCharge(getContext(req), orderId, key, applied));
});

export const setItemPacked = asyncHandler(async (req: Request, res: Response) => {
  const { itemId } = parse(itemIdParams, req.params);
  const { packed } = parse(packedSchema, req.body);
  res.json(await operations.setItemPacked(getContext(req), itemId, packed));
});

export const markComplimentary = asyncHandler(async (req: Request, res: Response) => {
  const { itemId } = parse(itemIdParams, req.params);
  const { reason, quantity } = parse(complimentarySchema, req.body);
  res.json(await operations.markComplimentary(getContext(req), itemId, reason, quantity));
});
