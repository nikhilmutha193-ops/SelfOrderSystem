import { z } from "zod";

import { blankToUndefined, objectId } from "../../core/validate";
import { STOCK_UNITS } from "../../models/StockItem";
import { STOCK_STORES } from "../../models/StockMovement";

const name = z
  .string({ error: "A name is required" })
  .trim()
  .min(1, { error: "A name is required" })
  .max(60, { error: "Keep the name under 60 characters" });

const quantity = (message: string) =>
  z.number({ error: message }).refine((n) => Number.isFinite(n) && n > 0, { error: message });

const note = z
  .string()
  .nullish()
  .transform((value) => (value ?? "").trim().slice(0, 200));

/** Which store a stock change is for: the kitchen (when left out) or the godown. */
const store = z.enum(STOCK_STORES, { error: "Choose the kitchen or the godown" });

const businessDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, { error: "Dates must be in YYYY-MM-DD format" });

export const idParams = z.object({ id: objectId() });
export const foodParams = z.object({ foodItemId: objectId("Invalid food item") });

export const stockItemSchema = z.object({
  name,
  unit: z.enum(STOCK_UNITS, { error: "Choose what the item is counted in" }),
  purchaseUnit: z
    .string()
    .nullish()
    .transform((value) => (value ?? "").trim().slice(0, 12)),
  purchaseFactor: z
    .number({ error: "Units per purchase unit must be a number" })
    .min(1, { error: "Units per purchase unit must be at least 1" })
    .default(1),
  reorderLevel: z
    .number({ error: "Reorder level must be a number" })
    .min(0, { error: "Reorder level can't be negative" })
    .default(0),
  isActive: z.boolean().default(true),
  /** Left out, it keeps what the item already is (new items are ingredients). */
  category: z.enum(["ingredient", "disposable", "vegetable"]).optional(),
});

export const movementSchema = z
  .object({
    stockItemId: objectId("Choose a stock item"),
    type: z.enum(["opening", "wastage", "adjustment"], { error: "Choose opening stock, wastage or adjustment" }),
    quantity: z
      .number({ error: "Enter a quantity" })
      .refine((n) => Number.isFinite(n) && n !== 0, { error: "Enter a quantity" }),
    unitCost: z.number().min(0, { error: "Cost can't be negative" }).nullish(),
    store: store.optional(),
    note,
  })
  .refine((m) => m.type === "adjustment" || m.quantity > 0, {
    error: "Enter a positive quantity",
    path: ["quantity"],
  })
  .refine((m) => m.type === "opening" || m.note.length > 0, {
    error: "Add a reason for wastage or adjustments",
    path: ["note"],
  });

export const DISPOSAL_REASONS = ["expired", "spoiled", "damaged", "spilled", "returned", "other"] as const;

/** Stock thrown away or sent back (expired, spoiled, damaged ...), kept apart from wastage in the kitchen. */
export const disposalSchema = z.object({
  stockItemId: objectId("Choose a stock item"),
  quantity: z
    .number({ error: "Enter a quantity" })
    .refine((n) => Number.isFinite(n) && n > 0, { error: "Enter a quantity above zero" }),
  reason: z.enum(DISPOSAL_REASONS, { error: "Choose why it is being disposed of" }),
  store: store.optional(),
  note,
});

export const recipeSchema = z.object({
  lines: z.array(
    z.object({
      stockItemId: objectId("Choose an ingredient"),
      quantity: quantity("Each ingredient needs a quantity above zero"),
      key: z.boolean().default(false),
    })
  ),
  modifierLines: z
    .array(
      z.object({
        groupName: z.string().trim().min(1),
        label: z.string().trim().min(1),
        stockItemId: objectId("Choose an ingredient"),
        quantity: quantity("Each extra needs a quantity above zero"),
      })
    )
    .default([]),
});

export const vendorSchema = z.object({
  name,
  phone: z
    .string()
    .nullish()
    .transform((value) => (value ?? "").trim().slice(0, 20)),
  gstin: z
    .string()
    .nullish()
    .transform((value) => (value ?? "").trim().toUpperCase())
    .refine((value) => value === "" || /^[0-9A-Z]{15}$/.test(value), { error: "GSTIN has 15 letters or digits" }),
});

export const purchaseSchema = z.object({
  vendorId: blankToUndefined(objectId("Choose a vendor")),
  invoiceRef: z
    .string()
    .nullish()
    .transform((value) => (value ?? "").trim().slice(0, 40)),
  purchasedOn: blankToUndefined(businessDate),
  store: store.optional(),
  lines: z
    .array(
      z.object({
        stockItemId: objectId("Choose a stock item"),
        quantity: quantity("Each line needs a quantity above zero"),
        unitPrice: z.number({ error: "Enter a price" }).min(0, { error: "Price can't be negative" }),
      }),
      { error: "Add at least one item" }
    )
    .min(1, { error: "Add at least one item" }),
});

export const countSchema = z.object({
  note,
  lines: z
    .array(
      z.object({
        stockItemId: objectId("Choose a stock item"),
        counted: z.number({ error: "Enter the counted quantity" }).min(0, { error: "Counted stock can't be negative" }),
      }),
      { error: "Count at least one item" }
    )
    .min(1, { error: "Count at least one item" }),
});

/** Sync: make stock match what is really there, by count and by value (what that stock is worth in rupees). */
export const syncSchema = z.object({
  note,
  lines: z
    .array(
      z
        .object({
          stockItemId: objectId("Choose a stock item"),
          counted: z.number({ error: "Enter the current count" }).min(0, { error: "The count can't be negative" }).optional(),
          value: z.number({ error: "Enter the value in rupees" }).min(0, { error: "The value can't be negative" }).optional(),
        })
        .refine((l) => l.counted !== undefined || l.value !== undefined, { error: "Give a count, a value or both" }),
      { error: "Sync at least one item" }
    )
    .min(1, { error: "Sync at least one item" })
    .max(2000, { error: "Sync at most 2000 items at a time" }),
});

export const rangeQuery = z.object({
  from: blankToUndefined(businessDate),
  to: blankToUndefined(businessDate),
});

/** How many past counts to list: a count saved for one item is a count of its own, so the list can run long. */
export const countListQuery = z.object({
  limit: blankToUndefined(z.coerce.number().int().min(1).max(300)),
});

export const disposableRulesSchema = z.object({
  rules: z
    .array(
      z.object({
        stockItemId: objectId("Choose a disposable item"),
        orderTypes: z
          .array(z.enum(["dine-in", "takeaway", "delivery"]))
          .min(1, { error: "Choose at least one order type for each rule" }),
        per: z.enum(["dish", "order"], { error: "Choose per dish or per order" }),
        quantity: z
          .number({ error: "Enter how many are used" })
          .refine((n) => Number.isFinite(n) && n > 0 && n <= 100, { error: "Enter how many are used (up to 100)" }),
      })
    )
    .max(20, { error: "You can add up to 20 rules" }),
});

export const settingsSchema = z
  .object({
    autoSoldOut: z.boolean({ error: "autoSoldOut must be true or false" }).optional(),
    godown: z.boolean({ error: "godown must be true or false" }).optional(),
  })
  .refine((s) => s.autoSoldOut !== undefined || s.godown !== undefined, {
    error: "autoSoldOut must be true or false",
    path: ["autoSoldOut"],
  });

/** Moving stock between the two stores, usually from the godown to the kitchen, for one or several items at once. */
export const transferSchema = z.object({
  from: store,
  to: store,
  note,
  lines: z
    .array(
      z.object({
        stockItemId: objectId("Choose a stock item"),
        quantity: quantity("Each line needs a quantity above zero"),
      }),
      { error: "Add at least one item" }
    )
    .min(1, { error: "Add at least one item" })
    .max(200, { error: "Move at most 200 items at a time" }),
});

export type StockItemInput = z.output<typeof stockItemSchema>;
export type MovementInput = z.output<typeof movementSchema>;
export type DisposableRulesInput = z.output<typeof disposableRulesSchema>;
export type DisposalInput = z.output<typeof disposalSchema>;
export const dishCostSchema = z.object({
  /** The dish's own cost per plate in rupees; null takes it off. */
  costPrice: z
    .number({ error: "Enter the cost per plate" })
    .min(0, { error: "Cost can't be negative" })
    .max(1000000, { error: "That cost is too large" })
    .nullable(),
  costMode: z.enum(["recipe", "manual"], { error: "Choose which cost to use" }),
});
export type DishCostInput = z.output<typeof dishCostSchema>;
export type RecipeInput = z.output<typeof recipeSchema>;
export type VendorInput = z.output<typeof vendorSchema>;
export type PurchaseInput = z.output<typeof purchaseSchema>;
export type CountInput = z.output<typeof countSchema>;
export type SyncInput = z.output<typeof syncSchema>;
export type TransferInput = z.output<typeof transferSchema>;

export const stockImportSchema = z.object({
  // One object per spreadsheet row: the header text as the key, the cell as the value.
  rows: z
    .array(z.record(z.string(), z.unknown()), { error: "rows must be a list" })
    .min(1, { error: "The file has no rows to import" })
    .max(2000, { error: "Import at most 2000 stock items at a time" }),
});
export type StockImportInput = z.output<typeof stockImportSchema>;

/** A filled-in count sheet: the same rows as an import, plus an optional note for the count it becomes. */
export const countImportSchema = stockImportSchema.extend({ note });
export type CountImportInput = z.output<typeof countImportSchema>;
