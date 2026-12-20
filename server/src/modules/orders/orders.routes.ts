import { Router } from "express";

import { requireAuth, requireModule } from "../../middleware/auth";
import { uploadImage } from "../../middleware/upload";
import {
  addOrderItems,
  applyCoupon,
  archiveOrders,
  cancelOrder,
  cancelOrderItem,
  exportOrdersCsv,
  exportOrdersPdf,
  generateBill,
  getInvoice,
  getInvoicePdf,
  getOrder,
  getPaymentProof,
  listInvoiceRegister,
  listMyOrders,
  listOrderCoupons,
  listOrders,
  markComplimentary,
  setItemPacked,
  mergeOrder,
  payAtCounter,
  payOrder,
  uploadPaymentProof,
  printBill,
  removeCoupon,
  removeAdjustment,
  removeDiscount,
  reopenBill,
  setAdjustment,
  setDiscount,
  setExtraCharge,
  setPackagingWaived,
  setServiceCharge,
  splitOrder,
  startCounterOrder,
  startDeliveryOrder,
  startDineInOrder,
  startTakeawayOrder,
  transferOrder,
  updateOrderCustomer,
  voidBill,
} from "./orders.controller";

const router = Router();

router.post("/dine-in", requireAuth("table"), requireModule("orders"), startDineInOrder);
router.post("/delivery", requireAuth("admin"), requireModule("orders"), startDeliveryOrder);
router.post("/counter", requireAuth("admin"), requireModule("orders"), startCounterOrder);
router.post("/takeaway", requireAuth("admin"), requireModule("orders"), startTakeawayOrder);

router.get("/", requireAuth("admin"), requireModule("orders"), listOrders);
router.delete("/", requireAuth("admin"), requireModule("orders"), archiveOrders);
router.get("/invoices", requireAuth("admin"), requireModule("orders"), listInvoiceRegister);
router.get("/report.csv", requireAuth("admin"), requireModule("orders"), exportOrdersCsv);
router.get("/report.pdf", requireAuth("admin"), requireModule("orders"), exportOrdersPdf);

router.get("/session/mine", requireAuth("table"), listMyOrders);
router.post("/:orderId/pay-at-counter", requireAuth("table"), payAtCounter);
router.get("/:orderId", requireAuth("table", "admin", "chef"), requireModule("orders"), getOrder);
router.get("/:orderId/invoice", requireAuth("table", "admin"), requireModule("orders"), getInvoice);
router.get("/:orderId/invoice/pdf", requireAuth("table", "admin"), requireModule("orders"), getInvoicePdf);
router.post("/:orderId/bill", requireAuth("admin"), requireModule("orders"), generateBill);
router.post("/:orderId/bill/print", requireAuth("admin"), requireModule("orders"), printBill);
router.post("/:orderId/reopen", requireAuth("admin"), requireModule("orders"), reopenBill);
router.post("/:orderId/void", requireAuth("admin"), requireModule("orders"), voidBill);
router.patch("/:orderId/pay", requireAuth("admin"), requireModule("orders"), payOrder);
// A screenshot of a UPI payment, kept in private storage; the order then names it when it is settled.
router.post("/:orderId/payment-proof", requireAuth("admin"), requireModule("orders"), uploadImage, uploadPaymentProof);
router.get("/:orderId/payment-proof/:name", requireAuth("admin"), requireModule("orders"), getPaymentProof);
router.patch("/:orderId/cancel", requireAuth("admin"), requireModule("orders"), cancelOrder);
router.patch("/:orderId/customer", requireAuth("table", "admin"), requireModule("orders"), updateOrderCustomer);

router.post("/:orderId/split", requireAuth("admin"), requireModule("orders"), splitOrder);
router.post("/:orderId/merge", requireAuth("admin"), requireModule("orders"), mergeOrder);
router.post("/:orderId/transfer", requireAuth("admin"), requireModule("orders"), transferOrder);
router.put("/:orderId/discount", requireAuth("admin"), requireModule("orders"), setDiscount);
router.delete("/:orderId/discount", requireAuth("admin"), requireModule("orders"), removeDiscount);
router.put("/:orderId/adjustment", requireAuth("admin"), requireModule("orders"), setAdjustment);
router.delete("/:orderId/adjustment", requireAuth("admin"), requireModule("orders"), removeAdjustment);
router.put("/:orderId/service-charge", requireAuth("admin"), requireModule("orders"), setServiceCharge);
router.put("/:orderId/packaging", requireAuth("admin"), requireModule("orders"), setPackagingWaived);
router.put("/:orderId/extra-charges", requireAuth("admin"), requireModule("orders"), setExtraCharge);

router.post("/:orderId/items", requireAuth("table", "admin"), requireModule("orders"), addOrderItems);
router.patch("/items/:itemId/complimentary", requireAuth("admin"), requireModule("orders"), markComplimentary);
router.patch("/items/:itemId/packed", requireAuth("admin"), requireModule("orders"), setItemPacked);
router.patch("/items/:itemId/cancel", requireAuth("admin"), requireModule("orders"), cancelOrderItem);

router.get("/:orderId/coupons", requireAuth("table", "admin"), requireModule("orders"), listOrderCoupons);
router.post("/:orderId/coupon", requireAuth("table", "admin"), requireModule("orders"), applyCoupon);
router.delete("/:orderId/coupon", requireAuth("table", "admin"), requireModule("orders"), removeCoupon);

export default router;
