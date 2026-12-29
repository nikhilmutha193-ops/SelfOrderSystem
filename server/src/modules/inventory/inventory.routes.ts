import { Router } from "express";

import { requireAuth, requireModule } from "../../middleware/auth";
import {
  applyCountSheet,
  applyImport,
  createCount,
  createPurchase,
  deletePurchase,
  createStockItem,
  createVendor,
  deleteStockItem,
  getSettings,
  itemLedger,
  createTransfer,
  lastCounts,
  listTransfers,
  listCounts,
  listPurchases,
  listRecipes,
  listStock,
  listVendors,
  postMovement,
  previewCountSheet,
  previewImport,
  saveRecipe,
  setDishCost,
  updateSettings,
  updateStockItem,
  updateVendor,
  usageReport,
  createDisposal,
  listDisposals,
  getDisposableRules,
  saveDisposableRules,
  syncStock,
} from "./inventory.controller";

const router = Router();

router.use(requireAuth("admin"), requireModule("inventory"));
router.get("/items", listStock);
router.post("/import/preview", previewImport);
router.post("/import/apply", applyImport);
router.post("/items", createStockItem);
router.put("/items/:id", updateStockItem);
router.delete("/items/:id", deleteStockItem);
router.get("/items/:id/movements", itemLedger);
router.post("/movements", postMovement);
router.post("/sync", syncStock);
router.get("/disposable-rules", getDisposableRules);
router.put("/disposable-rules", saveDisposableRules);
router.get("/disposals", listDisposals);
router.post("/disposals", createDisposal);
router.get("/recipes", listRecipes);
router.put("/recipes/:foodItemId", saveRecipe);
router.put("/recipes/:foodItemId/cost", setDishCost);
router.get("/vendors", listVendors);
router.post("/vendors", createVendor);
router.put("/vendors/:id", updateVendor);
router.get("/purchases", listPurchases);
router.post("/purchases", createPurchase);
router.delete("/purchases/:id", deletePurchase);
router.get("/transfers", listTransfers);
router.post("/transfers", createTransfer);
router.get("/counts", listCounts);
router.get("/counts/latest", lastCounts);
router.post("/counts/import/preview", previewCountSheet);
router.post("/counts/import/apply", applyCountSheet);
router.post("/counts", createCount);
router.get("/reports/usage", usageReport);
router.get("/settings", getSettings);
router.put("/settings", updateSettings);

export default router;
