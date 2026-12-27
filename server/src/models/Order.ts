import { model, Schema, Types } from "mongoose";

export type OrderType = "dine-in" | "takeaway" | "delivery";
export type OrderStatus = "open" | "billed" | "closed" | "cancelled";

export const ORDER_STATUSES: OrderStatus[] = ["open", "billed", "closed", "cancelled"];
export type OrderSource = "guest" | "counter" | "swiggy" | "zomato" | "kiosk";

/** A self-order kiosk order: which device took it, and whether the guest chose to pay at the counter. */
export interface IKioskOrder {
  deviceId: Types.ObjectId;
  payAtCounter: boolean;
}
export type PaymentMethod = "pending" | "cash" | "upi" | "card" | "online" | "wallet" | "credit" | "split";
export type OrderPriority = "normal" | "high" | "rush";
export type TenderMethod = "cash" | "upi" | "card" | "online" | "wallet" | "credit";

export const TENDER_METHODS: TenderMethod[] = ["cash", "upi", "card", "online", "wallet", "credit"];

export interface IPayment {
  method: TenderMethod;
  amount: number;
  reference?: string;
  /** UPI: the payer's mobile number, or the key of a screenshot kept in private storage (one of them is required). */
  payerPhone?: string;
  proofKey?: string;
  tendered?: number;
  change?: number;
  receivedBy?: string;
  receivedByName?: string;
  at: Date;
}

export interface IManualDiscount {
  type: "percent" | "flat";
  value: number;
  reason: string;
  by?: string;
}
export type DeliveryProvider = "Swiggy" | "Zomato" | "Uber-Eats" | "Other";

export interface IBillTaxLine {
  name: string;
  percent: number;
  base: number;
  amount: number;
}

/**
 * A manual correction in whole rupees, positive adds to the bill, negative takes off. With `beforeTax` (every
 * adjustment made since 27 December 2026) it is part of the taxable value, so GST is worked out on it; one saved before
 * has no `beforeTax` and is added after tax and round off, as it was then.
 */
export interface IOrderAdjustment {
  amount: number;
  /** The name printed on the invoice ("Corkage", "Breakage"...). Empty on adjustments made before it existed. */
  label?: string;
  /** An optional note, kept in the audit log only. */
  reason?: string;
  beforeTax?: boolean;
  by?: string;
  at?: Date;
}

export interface IBillSnapshot {
  subtotal: number;
  couponDiscount?: number;
  manualDiscount?: number;
  loyaltyDiscount?: number;
  discount: number;
  serviceChargePercent?: number;
  serviceCharge?: number;
  packagingCharge?: number;
  /** Named extra charges (delivery, cutlery...) as billed. */
  extraCharges?: { name: string; amount: number }[];
  couponCode?: string;
  taxableAmount: number;
  taxLines: IBillTaxLine[];
  roundOff: number;
  /**
   * Manual correction (see IOrderAdjustment). With `adjustmentBeforeTax` it is inside `taxableAmount`; without it, it
   * was added after tax and round off. Either way it is already inside grandTotal.
   */
  adjustment?: number;
  /** The adjustment's name, printed on the invoice; empty means "Adjustment". */
  adjustmentLabel?: string;
  adjustmentBeforeTax?: boolean;
  grandTotal: number;
  sac: string;
  placeOfSupply: string;
  legacy: boolean;
}

export interface IOrder {
  _id: Types.ObjectId;
  restaurantId: Types.ObjectId;
  orderType: OrderType;
  tableId?: Types.ObjectId;
  deliveryProvider?: DeliveryProvider;
  customerName: string;
  customerPhone?: string;
  /** "MM-DD", from the dine-in sign-in form. Kept on the order even with no phone yet, since a
   *  Customer record (where birthday normally lives) needs a phone to exist at all - this is the
   *  only place the birthday survives until one is added. See customers.service.ts's linkOrder. */
  customerBirthday?: string;
  /** Guest opted in to offers/marketing SMS at sign-in. Kept here the same way as
   *  customerBirthday, so it survives until a phone exists to carry it over to a Customer. */
  customerMarketingConsent?: boolean;
  members: number;
  checkinTime: Date;
  checkoutTime?: Date;
  status: OrderStatus;
  source: OrderSource;
  externalOrderId?: string;
  paymentMethod: PaymentMethod;
  couponCode?: string;
  discountAmount: number;
  estimatedReadyAt?: Date;
  sessionId?: string;
  invoiceNumber?: string;
  financialYear?: string;
  billedAt?: Date | null;
  bill?: IBillSnapshot | null;
  customerGstin?: string;
  kotSeq?: number;
  archivedAt?: Date | null;
  /** When the invoice was last sent to a printer or opened to print, and how many times: the cashier's "not printed yet" list. */
  invoicePrintedAt?: Date | null;
  invoicePrintCount?: number;
  cancelReason?: string;
  cancelledAt?: Date | null;
  voidedAt?: Date | null;
  voidReason?: string;
  payments: IPayment[];
  manualDiscount?: IManualDiscount | null;
  adjustment?: IOrderAdjustment | null;
  customerId?: Types.ObjectId | null;
  loyaltyRedeem?: { points: number; amount: number } | null;
  serviceChargeWaived?: boolean;
  /** Staff removed the packaging charge from this order. */
  packagingWaived?: boolean;
  /** Extra charges (by key) staff added to this order. */
  extraChargeKeys?: string[];
  /** Automatic extra charges (by key) staff removed from this order. */
  extraChargesOff?: string[];
  /** Money already given back through refunds (see the Refund model). */
  refundedTotal?: number;
  /** The guest left the table and the bill is settled at the counter (POS or Admin). The table no longer waits for it. */
  payAtCounter?: boolean;
  payAtCounterAt?: Date;
  priority?: OrderPriority;
  /** Priority of one kitchen ticket (by its token number, or "unsent"), so ticket 18 can be rush while ticket 21 is not. */
  ticketPriority?: Record<string, OrderPriority>;
  mergedInto?: Types.ObjectId | null;
  splitFrom?: Types.ObjectId | null;
  offline?: IOfflineSync | null;
  kiosk?: IKioskOrder | null;
  /** The number called out at pickup, reserved when a kiosk order is placed; its KOT uses it as the token. */
  pickupNumber?: number | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface IOfflineSync {
  clientId: string;
  createdAt: Date;
  clientTotal: number;
  syncedAt: Date;
  mismatch: boolean;
  note?: string;
}

const paymentSchema = new Schema<IPayment>(
  {
    method: { type: String, enum: TENDER_METHODS, required: true },
    amount: { type: Number, required: true, min: 0 },
    reference: { type: String, trim: true },
    payerPhone: { type: String, trim: true },
    proofKey: { type: String, trim: true },
    tendered: { type: Number, min: 0 },
    change: { type: Number, min: 0 },
    receivedBy: { type: String },
    receivedByName: { type: String },
    at: { type: Date, default: Date.now },
  },
  { _id: false }
);

const manualDiscountSchema = new Schema<IManualDiscount>(
  {
    type: { type: String, enum: ["percent", "flat"], required: true },
    value: { type: Number, required: true, min: 0 },
    reason: { type: String, required: true, trim: true },
    by: { type: String },
  },
  { _id: false }
);

const adjustmentSchema = new Schema<IOrderAdjustment>(
  {
    amount: { type: Number, required: true },
    label: { type: String, trim: true, default: "" },
    reason: { type: String, trim: true, default: "" },
    beforeTax: { type: Boolean, default: false },
    by: { type: String },
    at: { type: Date },
  },
  { _id: false }
);

const billSnapshotSchema = new Schema<IBillSnapshot>(
  {
    subtotal: { type: Number, required: true },
    couponDiscount: { type: Number, default: 0 },
    manualDiscount: { type: Number, default: 0 },
    loyaltyDiscount: { type: Number, default: 0 },
    discount: { type: Number, required: true },
    serviceChargePercent: { type: Number, default: 0 },
    serviceCharge: { type: Number, default: 0 },
    packagingCharge: { type: Number, default: 0 },
    extraCharges: {
      type: [new Schema({ name: String, amount: Number }, { _id: false })],
      default: [],
    },
    couponCode: { type: String },
    taxableAmount: { type: Number, required: true },
    taxLines: {
      type: [new Schema<IBillTaxLine>({ name: String, percent: Number, base: Number, amount: Number }, { _id: false })],
      default: [],
    },
    roundOff: { type: Number, default: 0 },
    adjustment: { type: Number, default: 0 },
    adjustmentLabel: { type: String, default: "" },
    adjustmentBeforeTax: { type: Boolean, default: false },
    grandTotal: { type: Number, required: true },
    sac: { type: String, default: "" },
    placeOfSupply: { type: String, default: "" },
    legacy: { type: Boolean, default: false },
  },
  { _id: false }
);

const orderSchema = new Schema<IOrder>(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: "Restaurant", required: true, index: true },
    orderType: { type: String, enum: ["dine-in", "takeaway", "delivery"], required: true },
    tableId: { type: Schema.Types.ObjectId, ref: "Table" },
    deliveryProvider: { type: String, enum: ["Swiggy", "Zomato", "Uber-Eats", "Other"] },
    customerName: { type: String, required: true, trim: true },
    customerPhone: { type: String, default: "", trim: true },
    customerBirthday: { type: String, default: "", trim: true },
    customerMarketingConsent: { type: Boolean, default: false },
    members: { type: Number, default: 1, min: 1 },
    checkinTime: { type: Date, default: Date.now },
    checkoutTime: { type: Date },
    status: { type: String, enum: ORDER_STATUSES, default: "open", index: true },
    source: { type: String, enum: ["guest", "counter", "swiggy", "zomato", "kiosk"], default: "guest" },
    externalOrderId: { type: String, trim: true, index: true },
    paymentMethod: {
      type: String,
      enum: ["pending", "cash", "upi", "card", "online", "wallet", "credit", "split"],
      default: "pending",
    },
    couponCode: { type: String, trim: true, uppercase: true },
    discountAmount: { type: Number, default: 0, min: 0 },
    estimatedReadyAt: { type: Date, default: null },
    sessionId: { type: String },
    invoiceNumber: { type: String },
    financialYear: { type: String },
    billedAt: { type: Date },
    bill: { type: billSnapshotSchema, default: null },
    customerGstin: { type: String, trim: true, uppercase: true },
    kotSeq: { type: Number },
    archivedAt: { type: Date, default: null },
    invoicePrintedAt: { type: Date, default: null },
    invoicePrintCount: { type: Number, default: 0 },
    cancelReason: { type: String, trim: true },
    cancelledAt: { type: Date, default: null },
    voidedAt: { type: Date, default: null },
    voidReason: { type: String, trim: true },
    payments: { type: [paymentSchema], default: [] },
    manualDiscount: { type: manualDiscountSchema, default: null },
    adjustment: { type: adjustmentSchema, default: null },
    customerId: { type: Schema.Types.ObjectId, ref: "Customer", default: null },
    loyaltyRedeem: {
      type: new Schema(
        { points: { type: Number, required: true }, amount: { type: Number, required: true } },
        { _id: false }
      ),
      default: null,
    },
    serviceChargeWaived: { type: Boolean, default: false },
    packagingWaived: { type: Boolean, default: false },
    extraChargeKeys: { type: [String], default: [] },
    extraChargesOff: { type: [String], default: [] },
    refundedTotal: { type: Number, default: 0, min: 0 },
    payAtCounter: { type: Boolean, default: false },
    payAtCounterAt: { type: Date },
    priority: { type: String, enum: ["normal", "high", "rush"], default: "normal" },
    ticketPriority: { type: Schema.Types.Mixed, default: undefined },
    mergedInto: { type: Schema.Types.ObjectId, ref: "Order", default: null },
    kiosk: {
      type: new Schema<IKioskOrder>(
        {
          deviceId: { type: Schema.Types.ObjectId, ref: "KioskDevice", required: true },
          payAtCounter: { type: Boolean, default: false },
        },
        { _id: false }
      ),
      default: null,
    },
    pickupNumber: { type: Number, default: null },
    splitFrom: { type: Schema.Types.ObjectId, ref: "Order", default: null },
    offline: {
      type: new Schema<IOfflineSync>(
        {
          clientId: { type: String, required: true },
          createdAt: { type: Date, required: true },
          clientTotal: { type: Number, required: true },
          syncedAt: { type: Date, required: true },
          mismatch: { type: Boolean, default: false },
          note: { type: String },
        },
        { _id: false }
      ),
      default: null,
    },
  },
  { timestamps: true }
);

orderSchema.index(
  { restaurantId: 1, invoiceNumber: 1 },
  { unique: true, partialFilterExpression: { invoiceNumber: { $type: "string" } } }
);
orderSchema.index({ restaurantId: 1, tableId: 1, sessionId: 1, status: 1 });
orderSchema.index(
  { restaurantId: 1, "offline.clientId": 1 },
  { unique: true, partialFilterExpression: { "offline.clientId": { $type: "string" } } }
);

export default model<IOrder>("Order", orderSchema);
