import type { PrintLayouts } from "../features/printing/layout";
export type Role = "admin" | "chef" | "table";

export interface TaxRate {
  _id?: string;
  name: string;
  percent: number;
}

export interface QrSettings {
  showLogo: boolean;
  showName: boolean;
  showAddress: boolean;
  instructionText: string;
  accentColor: string;
}

export interface GuestAccess {
  placeOrder: boolean;
  showMenu: boolean;
  showFeedback: boolean;
  /** The "Rate us" button on the menu page (off by default). */
  showRateUs: boolean;
}

export interface RequiredDetails {
  name: boolean;
  phone: boolean;
  members: boolean;
  birthday: boolean;
}

export interface TableLoginSettings {
  allowQrScan: boolean;
  /** Show the "Order now" buttons on the landing page. */
  showOrderNow?: boolean;
  /** Guests may sign in through a table's QR code. */
  allowQrLogin?: boolean;
  /** Guests may sign in with a table code and PIN. */
  allowPinLogin?: boolean;
  /** Guests may follow an order by its token number. Unset follows the service flow (cafe on). */
  allowTokenLogin?: boolean;
  requiredDetails?: RequiredDetails;
  qr?: GuestAccess;
  manual?: GuestAccess;
}

export type PrintPaperSize = "thermal58" | "thermal80" | "a5" | "a4";

export type PrintFontSize = "compact" | "normal" | "large";

export type GuestOrderMode = "auto" | "accept";

export interface KotSettings {
  guestOrderMode: GuestOrderMode;
  headerText: string;
  /** The name printed on kitchen tickets when it is not the restaurant name. */
  displayName?: string;
  subText?: string;
  showCustomerName: boolean;
  showTableInfo: boolean;
  footerNote: string;
  paperSize: PrintPaperSize;
  fontSize: PrintFontSize;
  showLogo: boolean;
  showPrices: boolean;
  showJainTag: boolean;
  splitByCategory: boolean;
  /** Categories ticked together print on one ticket when the KOT is split by category. */
  categoryGroups?: KotCategoryGroup[];
  /** Categories whose dishes each print on a ticket of their own (same token). */
  dishTicketCategoryIds?: string[];
  /** With those: one ticket for each plate instead of each dish line. */
  dishTicketPerPlate?: boolean;
  tokenStart: number;
  /** Details shown and text sizes per paper (58 mm, 80 mm, page). */
  layouts?: PrintLayouts;
  /** Which kitchen steps are used; a step that is off is skipped. */
  steps?: KotSteps;
  /** A dish with no station makes no KOT and is marked served when sent. Unset: follows the stations and printers. */
  noStationServed?: boolean;
  /** Where "Preparation time, actual vs estimated" stops the clock; it always starts when the KOT is generated. */
  prepMeasuredTo?: "ready" | "served";
  /** Where that clock starts: when the KOT is generated (default) or when the kitchen starts cooking. */
  prepMeasuredFrom?: "kot" | "cooking";
}

/** Cooking, Ready and Served: switching one off skips it. Ready and Served cannot both be off. */
export interface KotSteps {
  preparing: boolean;
  ready: boolean;
  served: boolean;
}

export interface KotCategoryGroup {
  categoryIds: string[];
}

export interface InvoiceSettings {
  invoicePrefix: string;
  placeOfSupply: string;
  /** The SAC printed on invoices and in the GST report; empty means 996331. */
  sacCode?: string;
  /** The name printed on invoices when it is not the restaurant name (up to four lines). */
  displayName?: string;
  subText?: string;
  headerOrder?: string[];
  detailsOrder?: string[];
  showCustomerPhone: boolean;
  /** Bills show the mobile number with the middle digits hidden, like 98XXXXXX10. */
  maskCustomerPhone?: boolean;
  footerNote: string;
  termsText: string;
  paperSize: PrintPaperSize;
  fontSize: PrintFontSize;
  showLogo: boolean;
  showUnitPrice: boolean;
  showJainTag: boolean;
  autoPrintBill: boolean;
  /** Details shown and text sizes per paper (58 mm, 80 mm, page). */
  layouts?: PrintLayouts;
}

export interface ChatModeration {
  enabled: boolean;
  mode: "mask" | "block";
  customWords: string[];
}

/** restaurant: order, cook, serve, then bill and pay. cafe: pay first; the kitchen gets the order once it is paid. */
export type ServiceFlow = "restaurant" | "cafe";

export type NameFont =
  | "heading"
  | "clean"
  | "classic"
  | "script"
  | "display"
  | "mono"
  | "elegant"
  | "modern"
  | "rounded"
  | "slab"
  | "condensed"
  | "fancy"
  | "calligraphy"
  | "brush"
  | "retro"
  | "marker"
  | "poster";

/** One piece of the restaurant name with its own style. A part with nothing set takes the style around it. */
export interface RestaurantNamePart {
  text: string;
  font?: NameFont;
  bold?: boolean;
  italic?: boolean;
  /** "#rrggbb", or "" for the colour around it. */
  color?: string;
  /** Size as a percent of the text around the name (100 = the same size). */
  size?: number;
}

export interface Restaurant {
  /** The name styled piece by piece (Settings > General > Restaurant name style); empty shows the plain name. */
  nameStyle?: RestaurantNamePart[];
  siteTitle?: string;
  faviconUrl?: string;
  /** "#rrggbb", or "" for the built-in terracotta. */
  brandColor?: string;
  _id: string;
  name: string;
  key?: string;
  logoUrl?: string;
  address?: string;
  gstin?: string;
  fssaiLicense?: string;
  tagline?: string;
  aboutText?: string;
  publicUrl?: string;
  heroImages: string[];
  dayEndTime: string;
  timezone?: string;
  tableAutoReleaseMinutes?: number;
  serviceFlow?: ServiceFlow;
  prepBufferMinutes?: number;
  prepMessageTemplate?: string;
  chatModeration?: ChatModeration;
  taxRates: TaxRate[];
  qrSettings: QrSettings;
  kotSettings: KotSettings;
  invoiceSettings: InvoiceSettings;
  billingSettings?: BillingSettings;
}

export type ServeWhen = "before" | "with" | "after";

export const SERVE_WHEN_LABEL: Record<ServeWhen, string> = { before: "Before meal", with: "With meal", after: "After meal" };

export interface Category {
  _id: string;
  name: string;
  description?: string;
  isActive: boolean;
  defaultStationId?: string | null;
  /** Dishes of this category ask "Before meal or after meal?" (beverages, desserts...). */
  askServeTiming?: boolean;
}

export interface Subcategory {
  _id: string;
  categoryId: string;
  name: string;
  description?: string;
  isActive: boolean;
}

export type FoodType = "veg" | "non-veg" | "egg";

export type Translations = Record<string, { name?: string; description?: string }>;

export interface ModifierOption {
  label: string;
  priceDelta: number;
}

export interface ModifierGroup {
  name: string;
  type: "single" | "multi";
  required: boolean;
  options: ModifierOption[];
}

export interface SelectedModifier {
  groupName: string;
  label: string;
  priceDelta: number;
}

export interface FoodItem {
  _id: string;
  categoryId: string;
  subcategoryId: string;
  name: string;
  price: number;
  description?: string;
  imageUrl?: string;
  isActive: boolean;
  isBestseller: boolean;
  bestsellerEmoji?: string;
  isTodaySpecial?: boolean;
  jainAvailable?: boolean;
  spiceAdjustable?: boolean;
  foodType?: FoodType;
  rating?: number;
  prepTimeMinutes?: number;
  translations?: Translations;
  modifierGroups?: ModifierGroup[];
  stationId?: string | null;
  shortCode?: string;
  pairsWith?: string[];
  priceRules?: PriceRules;
  packagingCharge?: number;
  comboItems?: { foodItemId: string; quantity: number }[];
  reviewSum?: number;
  reviewCount?: number;
}

export interface MenuFoodItem {
  _id: string;
  name: string;
  price: number;
  description?: string;
  imageUrl?: string;
  isBestseller?: boolean;
  bestsellerEmoji?: string;
  isTodaySpecial?: boolean;
  /** False when the dish can't be made without onion and garlic. */
  jainAvailable?: boolean;
  /** Its category asks "When should we serve this?" (before or after the meal). */
  askServeTiming?: boolean;
  spiceAdjustable?: boolean;
  foodType?: FoodType;
  rating?: number;
  translations?: Translations;
  modifierGroups?: ModifierGroup[];
  guestRating?: number | null;
  reviewCount?: number;
  components?: ComboComponent[];
}

export interface MenuSubcategory {
  _id: string;
  name: string;
  description?: string;
  translations?: Translations;
  foodItems: MenuFoodItem[];
}

export interface MenuCategory {
  _id: string;
  name: string;
  description?: string;
  translations?: Translations;
  subcategories: MenuSubcategory[];
}

export interface TableRow {
  _id: string;
  code: string;
  password?: string;
  qrToken?: string;
  status: TableStatus;
  isGuest?: boolean;
  occupiedAt?: string;
  autoReleaseMinutes?: number | null;
  captainId?: string | null;
  areaId?: string | null;
  /** Guests at this table see the notify-staff buttons (on unless switched off). */
  showNotifyStaff?: boolean;
  /** The statuses staff may set by hand right now, given the table's orders. */
  allowedStatuses?: TableStatus[];
  /** A confirmed booking holding the table now or within half an hour (shown as Reserved). */
  reservation?: TableReservation | null;
}

/** A confirmed booking shown on the table maps as Reserved. */
export interface TableReservation {
  bookingId: string;
  customerName: string;
  phoneDisplay: string;
  partySize: number;
  slotStart: string;
  slotEnd: string;
  /** The slot has started. */
  current: boolean;
}

export interface Area {
  _id: string;
  name: string;
}

export interface PriceRules {
  takeaway?: number | null;
  delivery?: number | null;
  areas?: { areaId: string; price: number }[];
}

export interface ComboComponent {
  foodItemId?: string;
  name: string;
  quantity: number;
}

export interface ChefRow {
  _id: string;
  username: string;
  password?: string;
  stationId?: string | null;
}

export type OrderType = "dine-in" | "takeaway" | "delivery";

export type OrderStatus = "open" | "billed" | "closed" | "cancelled";

export type PaymentMethod = "pending" | "cash" | "upi" | "card" | "online" | "wallet" | "credit" | "split";
export type TenderMethod = "cash" | "upi" | "card" | "online" | "wallet" | "credit";
export type TableStatus = "available" | "occupied" | "awaiting_payment";

export const TENDER_LABELS: Record<TenderMethod, string> = {
  cash: "Cash",
  upi: "UPI",
  card: "Card",
  online: "Online",
  wallet: "Wallet",
  credit: "Pay later",
};

export interface Payment {
  method: TenderMethod;
  amount: number;
  reference?: string;
  /** UPI: the payer's mobile number and/or the key of a saved screenshot. */
  payerPhone?: string;
  proofKey?: string;
  tendered?: number;
  change?: number;
  receivedByName?: string;
  at: string;
}

/**
 * A manual correction in whole rupees: positive adds to the bill, negative takes off. With `beforeTax` (all made since
 * 27 December 2026) it is part of the taxable value; an older one was added after tax and round off.
 */
export interface OrderAdjustment {
  amount: number;
  /** The name printed on the invoice; empty on older ones. */
  label?: string;
  /** Optional note, for the audit log. */
  reason?: string;
  beforeTax?: boolean;
}

export interface ManualDiscount {
  type: "percent" | "flat";
  value: number;
  reason: string;
}

/** "after": guests eat, then pay the bill. "upfront": each dine-in order is paid before it goes to the kitchen. */
export type DineInPayment = "after" | "upfront";

/** A named extra charge on the bill (delivery, cutlery, parcel box...). */
export interface ExtraCharge {
  key?: string;
  name: string;
  type: "fixed" | "percent";
  value: number;
  /** Order types it applies to when automatic. */
  orderTypes: OrderType[];
  autoApply: boolean;
  active: boolean;
}

export interface BillingSettings {
  serviceChargePercent: number;
  /** `perPlate` uses each dish's own packaging charge; `flat` charges one amount per order. */
  packagingMode?: "perPlate" | "flat";
  packagingFlatCharge?: number;
  extraCharges?: ExtraCharge[];
  maxStaffDiscountPercent: number;
  /** Free plates of one dish per order (1 to 50), and of all dishes together (0 = no limit). */
  complimentaryPerItemMax?: number;
  complimentaryPerOrderMax?: number;
  upiVpa: string;
  upiPayeeName: string;
  /** Retired: "How you serve" decides whether dine-in guests pay first. */
  dineInPayment?: DineInPayment;
  /** Takeaway and counter orders are paid first (always on in the cafe flow). */
  takeawayPayFirst?: boolean;
  /** False: the POS skips the table map and starts orders without a table. Default true. */
  posUseTables?: boolean;
  /** Which ways a guest sees to pay their own order. */
  guestPayOptions?: { online: boolean; upiQr: boolean; counter: boolean };
}

export type DeliveryProvider = "Swiggy" | "Zomato" | "Uber-Eats" | "Other";

export type OrderPriority = "normal" | "high" | "rush";

export interface Order {
  _id: string;
  restaurantId: string;
  orderType: OrderType;
  tableId?: string | { _id: string; code: string };
  deliveryProvider?: DeliveryProvider;
  customerName: string;
  customerPhone: string;
  customerBirthday?: string;
  customerMarketingConsent?: boolean;
  members: number;
  checkinTime: string;
  checkoutTime?: string;
  status: OrderStatus;
  paymentMethod: PaymentMethod;
  couponCode?: string;
  discountAmount: number;
  source?: "guest" | "counter" | "swiggy" | "zomato" | "kiosk";
  /** Set on kiosk orders: payAtCounter means the guest chose to pay cash at the counter. */
  kiosk?: { deviceId: string; payAtCounter: boolean } | null;
  /** The pickup number a kiosk order was given; its KOT uses it as the token. */
  pickupNumber?: number | null;
  externalOrderId?: string;
  estimatedReadyAt?: string | null;
  priority?: OrderPriority;
  /** Priority of each kitchen ticket by token number (or "unsent"). */
  ticketPriority?: Record<string, OrderPriority>;
  /** Money already given back through refunds. */
  refundedTotal?: number;
  kitchen?: OrderKitchenSummary;
  invoiceNumber?: string;
  billedAt?: string | null;
  bill?: BillSnapshot | null;
  customerGstin?: string;
  archivedAt?: string | null;
  /** When the invoice was last sent to a printer or opened to print (null: never), and how many times. */
  invoicePrintedAt?: string | null;
  invoicePrintCount?: number;
  cancelReason?: string;
  voidedAt?: string | null;
  voidReason?: string;
  payments?: Payment[];
  manualDiscount?: ManualDiscount | null;
  adjustment?: OrderAdjustment | null;
  serviceChargeWaived?: boolean;
  packagingWaived?: boolean;
  /** The guest left the table to pay at the counter; the bill is settled in the POS or Admin. */
  payAtCounter?: boolean;
  customerId?: string | null;
  loyaltyRedeem?: { points: number; amount: number } | null;
  mergedInto?: string | null;
  splitFrom?: string | null;
  offline?: {
    clientId: string;
    createdAt: string;
    clientTotal: number;
    syncedAt: string;
    mismatch: boolean;
    note?: string;
  } | null;
}

export interface BillSnapshot extends InvoiceTotals {
  couponCode?: string;
  sac: string;
  placeOfSupply: string;
  legacy: boolean;
}

export type ItemCancelReason = "wrong_item" | "guest_changed_mind" | "quality" | "out_of_stock" | "other";

export const ITEM_CANCEL_REASON_LABELS: Record<ItemCancelReason, string> = {
  wrong_item: "Wrong item entered",
  guest_changed_mind: "Guest changed their mind",
  quality: "Quality problem",
  out_of_stock: "Out of stock",
  other: "Other",
};

export type InvoiceRegisterStatus = "reopened" | "unpaid" | "paid" | "cancelled" | "voided";

export interface InvoiceRegisterRow {
  orderId: string;
  invoiceNumber: string | null;
  legacy: boolean;
  billedAt: string | null;
  customerName: string;
  customerGstin: string;
  /** The restaurant's own GST number. */
  sellerGstin?: string;
  orderType: OrderType;
  status: InvoiceRegisterStatus;
  paymentMethod: PaymentMethod;
  grandTotal: number | null;
  taxableAmount?: number | null;
  taxLines?: { name: string; percent: number; amount: number }[];
  /** Total GST on the bill, and the SAC and place of supply saved on it. */
  gst?: number | null;
  sac?: string;
  placeOfSupply?: string;
  reason: string;
  /** Money given back since the bill was paid (the invoice keeps its number and total). */
  refunded?: number;
  refundStatus?: "full" | "partial" | null;
  /** What was received less the refunds, null while nothing was refunded. */
  netReceived?: number | null;
}

export interface OrderKitchenSummary {
  active: number;
  served: number;
  ready: number;
  preparing: number;
  pendingSent: number;
  pendingUnsent: number;
}

export type OrderItemStatus = "pending" | "preparing" | "ready" | "served" | "cancelled";

export interface OrderItem {
  _id: string;
  refundedQty?: number;
  orderId: string;
  foodItemId: string;
  foodName: string;
  unitPrice: number;
  quantity: number;
  total: number;
  isJain: boolean;
  /** Served before or after the meal (beverages, desserts...); empty when it was not asked. */
  serveWhen?: ServeWhen | null;
  /** Staff marked the line to be packed (parcel), even on a dine-in order. */
  isPacked?: boolean;
  status: OrderItemStatus;
  kotRound: number | null;
  tokenNumber: number | null;
  kotPrintedAt: string | null;
  readyAt?: string | null;
  /** The dish's prep time in minutes, sent with the kitchen queue (0 or missing: none set). */
  prepMinutes?: number | null;
  modifiers?: SelectedModifier[];
  note?: string;
  /** "refunded" is set when a refund gave the whole line back (it is not a reason staff pick). */
  cancelReason?: ItemCancelReason | "refunded";
  cancelNote?: string;
  /** The dish has no station: no KOT was made and it was marked served when sent. */
  servedDirect?: boolean;
  complimentary?: boolean;
  /** Plates of the line that are free (the line keeps its quantity; only the rest is charged). */
  freeQty?: number;
  complimentaryReason?: string;
  stationId?: string | null;
  packagingCharge?: number;
  components?: ComboComponent[];
}

/** How a bill's invoice changed when a dish was cancelled on it (same invoice number, new amount to pay). */
export interface InvoiceChange {
  number?: string;
  was: number;
  now: number;
  /** A coupon taken off because the bill fell below its minimum order. */
  couponRemoved: string | null;
}

/** What cancelling a dish answers: the cancelled line, and on a bill that is made but not paid how the invoice changed. */
export type CancelledItem = OrderItem & { invoice?: InvoiceChange };

export interface InvoiceTaxLine {
  name: string;
  percent: number;
  base: number;
  amount: number;
}

export interface InvoiceTotals {
  subtotal: number;
  couponDiscount?: number;
  manualDiscount?: number;
  loyaltyDiscount?: number;
  discount: number;
  serviceChargePercent?: number;
  serviceCharge?: number;
  packagingCharge?: number;
  extraCharges?: { name: string; amount: number }[];
  taxableAmount: number;
  taxLines: InvoiceTaxLine[];
  roundOff: number;
  /** A manual correction (already inside grandTotal): before tax when `adjustmentBeforeTax`, else after round off. */
  adjustment?: number;
  /** Its name for the invoice; empty means "Adjustment". */
  adjustmentLabel?: string;
  adjustmentBeforeTax?: boolean;
  grandTotal: number;
}

/** One of the guest's own orders in this table session (see `GET /orders/session/mine`). */
export interface MyOrder {
  orderId: string;
  status: OrderStatus;
  /** The order the guest's sign-in is on now (the latest round). */
  current: boolean;
  placedAt: string;
  itemCount: number;
  tokens: number[];
  ready: boolean;
  /** Every dish has been served. */
  served: boolean;
  total: number;
}

export interface OrderDetailResponse {
  order: Order;
  items: OrderItem[];
  totals: InvoiceTotals;
  /** The code of the order's table, when it has one. */
  tableCode?: string | null;
  /** Staff only, open orders: the extra charges they can add or remove on this order. */
  extraChargeOptions?: { key: string; name: string; type: "fixed" | "percent"; value: number; applied: boolean }[];
  prepMessageTemplate?: string;
  prepBufferMinutes?: number;
  guestOrderMode?: GuestOrderMode;
  dineInPayment?: DineInPayment;
  /** The guest can pay this order online (Razorpay is set up and the order is unpaid). */
  onlinePayment?: boolean;
  /** Staff only: a Paytm UPI QR made for this bill can be shown in the Settle dialog (it settles the bill by itself). */
  paytmQr?: boolean;
  /** Pay options the owner allows a guest to see (counter payment note). */
  payOptions?: { counter: boolean };
  payment?: { upiVpa: string; upiPayeeName: string };
}

export interface KotQueueGroup {
  order: Order;
  items: OrderItem[];
  tokenNumber: number | null;
  /** Set by the kitchen screen when an order's tokens are split into their own tickets. */
  key?: string;
  /** This ticket's own priority (its token's, else the order's). */
  priority?: OrderPriority;
  /** The kitchen steps in use, sent with every queue group. */
  steps?: KotSteps;
}

export interface DashboardSummary {
  openOrdersToday: number;
  closedOrdersToday: number;
  salesToday: number;
  pendingKotItems: number;
  /** Sent to the kitchen today and not served yet, paid or not. */
  itemsInKitchen?: number;
  unreadChatCount: number;
  tablesAwaitingPayment?: number;
  /** Cafe flow: orders waiting to be paid before they go to the kitchen. */
  ordersAwaitingPayment?: number;
  refundsToday?: number;
  /** Orders cancelled and paid bills voided today, with what their bills were: none of it is in `salesToday`. */
  cancelledOrdersToday?: number;
  cancelledAmountToday?: number;
  serviceFlow?: ServiceFlow;
  lowStockItems?: number;
  businessDayStart: string;
}

export type ChatSenderRole = "table" | "admin";

export interface ChatMessage {
  _id: string;
  orderId: string;
  senderRole: ChatSenderRole;
  senderName: string;
  message: string;
  flagged?: boolean;
  createdAt: string;
}

export interface ChatConversation {
  orderId: string;
  order: Order;
  lastMessage: string;
  lastSenderRole: ChatSenderRole;
  lastAt: string;
  unreadCount: number;
}

export interface CartLine {
  lineId: string;
  foodItemId: string;
  name: string;
  price: number;
  quantity: number;
  modifiers?: SelectedModifier[];
  note?: string;
  isJain?: boolean;
  serveWhen?: ServeWhen | null;
  isPacked?: boolean;
}

export interface ApiErrorBody {
  message: string;
}

export type TeamMemberRole = "owner" | "chef";

export interface TeamMember {
  _id: string;
  restaurantId: string;
  role: TeamMemberRole;
  name: string;
  title?: string;
  bio?: string;
  photoUrl?: string;
  sortOrder: number;
  isActive: boolean;
}

export type CouponType = "percent" | "flat";

export interface Coupon {
  _id: string;
  restaurantId: string;
  code: string;
  type: CouponType;
  value: number;
  minOrderValue: number;
  maxDiscountAmount?: number;
  usageLimit?: number;
  usedCount: number;
  /** Max times one mobile number may use this coupon. Blank means no per-customer cap. */
  perCustomerLimit?: number;
  expiresAt?: string;
  isActive: boolean;
}

export interface Award {
  _id: string;
  restaurantId: string;
  title: string;
  issuer?: string;
  year?: number;
  imageUrl?: string;
  description?: string;
  sortOrder: number;
  isActive: boolean;
}

export interface PromoBanner {
  _id: string;
  restaurantId: string;
  title?: string;
  desktopImageUrl: string;
  /** Falls back to desktopImageUrl on the public page if blank. */
  mobileImageUrl?: string;
  linkUrl?: string;
  sortOrder: number;
  isActive: boolean;
  /** always: every time the landing page opens; session: once per visit; daily: once a day per device. */
  showFrequency?: "always" | "session" | "daily";
  /** Shown only between these (ISO times; null = no limit). */
  startAt?: string | null;
  endAt?: string | null;
  /** Seconds after the page loads before it pops up (0 to 30). */
  delaySeconds?: number;
}

export interface Review {
  _id: string;
  restaurantId: string;
  tableId?: string | { _id: string; code: string };
  customerName: string;
  rating: number;
  comment: string;
  isApproved: boolean;
  /** Who sent it: a table guest, the feedback QR, or Google. */
  source?: "table" | "qr" | "google";
  phone?: string;
  relativeDate?: string;
  createdAt: string;
}

export interface GoogleReview {
  author: string;
  rating: number;
  text: string;
  relativeDate?: string;
  profilePhotoUrl?: string;
}

export interface LandingRestaurant {
  _id: string;
  name: string;
  nameStyle?: RestaurantNamePart[];
  tagline?: string;
  aboutText?: string;
  heroImages: string[];
  logoUrl?: string;
  address?: string;
  /** The restaurant's timezone (opening hours on the landing page are worked out in it). */
  timezone?: string;
}

export interface LandingBestseller {
  _id: string;
  name: string;
  price: number;
  description?: string;
  imageUrl?: string;
  bestsellerEmoji?: string;
}

export interface LandingTodaySpecialGroup {
  categoryId: string;
  categoryName: string;
  items: {
    _id: string;
    name: string;
    price: number;
    description?: string;
    imageUrl?: string;
  }[];
}

export interface LandingData {
  restaurant: LandingRestaurant;
  content?: LandingContent;
  team: TeamMember[];
  bestsellers: LandingBestseller[];
  todaySpecials: LandingTodaySpecialGroup[];
  banners: PromoBanner[];
  reviews: Review[];
  awards: Award[];
  googleReviews: GoogleReview[];
  /** Whether table booking is switched on (the Book a table button shows only then). */
  booking?: { enabled: boolean };
  /** Photo posts fetched from Instagram for "Latest posts" (empty: the drawn stand-ins show). */
  instagramPosts?: { caption: string; url: string; imageUrl: string }[];
  /** The Instagram page's details for the reels section's profile card; null: the plain logo, handle and Follow. */
  instagramProfile?: {
    username: string;
    pageUrl: string;
    name: string;
    biography: string;
    pictureUrl: string;
    /** Null while the owner hides the counts. */
    counts: { posts: number | null; followers: number | null; following: number | null } | null;
  } | null;
}

export interface OrderCoupon {
  code: string;
  type: "percent" | "flat";
  value: number;
  minOrderValue: number;
  maxDiscountAmount?: number;
  eligible: boolean;
  discount: number;
  reason: string | null;
}

export interface LandingLink {
  label: string;
  url: string;
}

export interface LandingButtons {
  /** The yellow Order Now pill in the top menu. */
  navOrder: boolean;
  tiffinButton: boolean;
  reelsFollow: boolean;
  postsFollow: boolean;
  reelPlay: boolean;
  reviewArrows: boolean;
  bandButton: boolean;
  directions: boolean;
  outletMenu: boolean;
  orderCardButton: boolean;
}

export interface LandingContent {
  /** The "Book a table" button: shown while table booking is on, with its text and where it goes on the page. */
  bookButton?: { show: boolean; label: string; where: "hero" | "menu" | "both" };
  hero: {
    eyebrow: string;
    headline: string;
    subtitle: string;
    showEyebrow: boolean;
    showHeadline: boolean;
    showSubtitle: boolean;
    primaryLabel: string;
    secondaryLabel: string;
    primaryShow?: boolean;
    primaryUrl?: string;
    secondaryShow?: boolean;
    secondaryUrl?: string;
    eyebrowColor: string;
    headlineColor: string;
    subtitleColor: string;
    slides: { desktopUrl: string; mobileUrl: string }[];
    textAlignMobile: "" | "left" | "center" | "right";
    textAlignDesktop: "" | "left" | "center" | "right";
    verticalAlignMobile: "" | "top" | "center" | "bottom";
    verticalAlignDesktop: "" | "top" | "center" | "bottom";
  };
  serve: {
    enabled: boolean;
    title: string;
    lead: string;
    hint: string;
    /** `hidden`: saved but not on the website. */
    items: { title: string; text: string; imageUrl: string; hidden?: boolean }[];
  };
  menu: {
    enabled: boolean;
    eyebrow: string;
    title: string;
    lead: string;
    ctaLabel: string;
    showCta?: boolean;
    showCardButton?: boolean;
    /** The price on each dish card of the landing page (off hides it there only). */
    showPrices?: boolean;
  };
  todaySpecial: { enabled: boolean; eyebrow: string; title: string; lead: string };
  reviews?: {
    enabled: boolean;
    eyebrow: string;
    title: string;
    lead: string;
    maxItems: number;
    showGoogle: boolean;
  };
  story: {
    enabled: boolean;
    eyebrow: string;
    title: string;
    text: string;
    quote: string;
    quoteCite: string;
    imageUrl: string;
    caption: string;
  };
  outlets: {
    enabled: boolean;
    eyebrow: string;
    title: string;
    showOrderCard: boolean;
    orderCardEyebrow: string;
    orderCardTitle: string;
    orderCardText: string;
    items: {
      city: string;
      area: string;
      address: string;
      /** Free text, used only while no opening times are set. */
      hours: string;
      /** Opening hours, "HH:mm" ("" = not set); a closing time before the opening time runs past midnight. */
      daysLabel?: string;
      openTime?: string;
      closeTime?: string;
      weekendDifferent?: boolean;
      weekendOpenTime?: string;
      weekendCloseTime?: string;
      /** 0 = Sunday ... 6 = Saturday. */
      closedDays?: number[];
      mapUrl: string;
      /** The Google Maps embed pasted in the admin (its address only). */
      mapEmbed?: string;
      /** Worked out by the server on save: the map shown, and where it came from. */
      mapSrc?: string;
      mapSource?: "embed" | "link" | "address" | "";
      comingSoon: boolean;
      hidden?: boolean;
    }[];
  };
  menuCard?: {
    enabled: boolean;
    eyebrow: string;
    title: string;
    lead: string;
    images: { imageUrl: string; caption: string }[];
  };
  seo?: { title: string; description: string; keywords: string; imageUrl: string; structuredData: boolean };
  embed?: { items: { name: string; code: string; position: "head" | "page" | "end"; visible: boolean }[] };
  nav?: { items: { label: string; href: string; visible: boolean }[] };
  reels: {
    enabled: boolean;
    title: string;
    lead: string;
    followUrl: string;
    followLabel: string;
    items: { caption: string; url: string; imageUrl: string }[];
  };
  /** The three drawn scenes (the city, the tiffin table, the coffee filter): a switch and the words for each. */
  scenes?: {
    jaipur: { enabled: boolean; title: string; text: string; places: { title: string; text: string }[] };
    tiffin: { enabled: boolean; title: string; text: string; buttonLabel: string };
    kaffi: { enabled: boolean; title: string; text: string; steps: { title: string; text: string }[] };
  };
  /** Admin → Landing page → Buttons: each button without a switch of its own elsewhere (all on by default). */
  buttons?: LandingButtons;
  partnership: { enabled: boolean; title: string; text: string; ctaLabel: string; ctaUrl: string };
  footer: {
    tagline: string;
    contacts: LandingLink[];
    socials: LandingLink[];
    showLogo?: boolean;
    /** Each column shown or not, with its heading ("" = the standard one). */
    explore?: { show: boolean; title: string };
    contact?: { show: boolean; title: string };
    social?: { show: boolean; title: string };
    /** The "Order" column (Start your order), shown when there are no social links. */
    order?: { show: boolean; title: string };
    /** "Good to know" lines (Service, Payment, Parking...). */
    info?: { show: boolean; title: string; lines: { label: string; value: string }[] };
    /** Empty: "© <year> <name>. All rights reserved." */
    copyright?: string;
    fssai?: string;
    gstin?: string;
  };
}

export const PRINT_PAPER_SIZE_LABELS: Record<PrintPaperSize, string> = {
  thermal58: "Thermal 58mm",
  thermal80: "Thermal 80mm",
  a5: "A5",
  a4: "A4",
};

export const PRINT_FONT_SIZE_LABELS: Record<PrintFontSize, string> = {
  compact: "Compact",
  normal: "Normal",
  large: "Large",
};

export interface CashMovement {
  type: "in" | "out";
  amount: number;
  reason: string;
  byName?: string;
  at: string;
}

export interface Shift {
  _id: string;
  openedAt: string;
  openedByName?: string;
  openingFloat: number;
  isOpen: boolean;
  cashMovements: CashMovement[];
  closedAt?: string | null;
  closedByName?: string;
  countedCash?: number;
  expectedCash?: number;
  variance?: number;
  closingNote?: string;
  cashSales?: number;
  cashIn?: number;
  cashOut?: number;
  cashRefunds?: number;
}

export interface NamedAmount {
  name: string;
  amount: number;
  count: number;
}

export interface DayReport {
  businessDate: string;
  window: { start: string; end: string };
  closed: { closedAt: string; closedByName?: string } | null;
  invoiceRange: { first: string | null; last: string | null; count: number };
  totals: {
    bills: number;
    gross: number;
    discounts: number;
    serviceCharge: number;
    packagingCharge?: number;
    taxable: number;
    tax: number;
    roundOff: number;
    /** Older manual corrections, added after tax (missing in day reports saved before they existed). */
    adjustment?: number;
    /** Manual corrections made before GST: already inside `taxable`. */
    taxAdjustment?: number;
    net: number;
  };
  byOrderType: NamedAmount[];
  byPaymentMethod: NamedAmount[];
  byCategory: NamedAmount[];
  taxes: { name: string; percent: number; amount: number }[];
  voids: { count: number; amount: number; bills: { invoiceNumber?: string; amount: number; reason?: string }[] };
  cancelledBills: {
    count: number;
    amount: number;
    bills: { invoiceNumber?: string; amount: number; reason?: string }[];
  };
  complimentary: { count: number; value: number };
  unsettled: {
    orderId: string;
    customerName: string;
    status: OrderStatus;
    invoiceNumber: string | null;
    checkinTime: string;
    amount: number | null;
  }[];
  shifts: {
    openedAt: string;
    closedAt: string | null;
    openedByName?: string;
    openingFloat: number;
    expectedCash: number | null;
    countedCash: number | null;
    variance: number | null;
  }[];
}

export interface DayCloseRecord {
  _id: string;
  businessDate: string;
  closedAt: string;
  closedByName?: string;
  carriedForward: string[];
}

export interface Station {
  _id: string;
  name: string;
}

export interface PrintAgent {
  _id: string;
  name: string;
  paired: boolean;
  online: boolean;
  pairedAt?: string | null;
  lastSeenAt?: string | null;
  pairingExpiresAt?: string | null;
}

export interface PairingCode {
  agentId: string;
  name: string;
  pairingCode: string;
  expiresAt: string;
}

export type PrinterConnection = { type: "network"; host: string; port: number } | { type: "shared"; shareName: string };

export interface Printer {
  _id: string;
  name: string;
  agentId: string;
  connection: PrinterConnection;
  paperWidth: 58 | 80;
  printsBills: boolean;
  printsUnroutedKots: boolean;
  stationIds: string[];
  isActive: boolean;
}

export type PrinterInput = Omit<Printer, "_id">;

export type PrintJobStatus = "queued" | "sent" | "printed" | "failed";

export interface PrintJob {
  _id: string;
  printerId: string;
  printerName: string;
  kind: "kot" | "bill" | "test";
  title: string;
  status: PrintJobStatus;
  attempts: number;
  lastError?: string;
  createdAt: string;
  printedAt?: string | null;
}

export interface PrintingStatus {
  printersConfigured: boolean;
  billPrinterConfigured: boolean;
  autoPrintBill: boolean;
  agentsOnline: number;
  agentsTotal: number;
  failedToday: number;
}

export interface PosMenuItem {
  _id: string;
  name: string;
  price: number;
  categoryId: string;
  foodType?: FoodType;
  imageUrl?: string;
  shortCode: string | null;
  isBestseller?: boolean;
  jainAvailable?: boolean;
  askServeTiming?: boolean;
  spiceAdjustable?: boolean;
  modifierGroups: ModifierGroup[];
  stationId: string | null;
  prices?: { takeaway: number | null; delivery: number | null; areas: Record<string, number> };
  packagingCharge?: number;
  components?: { name: string; quantity: number }[];
}

export interface PosBilling {
  restaurantName: string;
  address: string;
  gstin: string;
  taxRates: { name: string; percent: number }[];
  serviceChargePercent: number;
  footerNote: string;
  dineInPayment?: DineInPayment;
  takeawayPayFirst?: boolean;
  /** False: no table map in the POS; every order starts without a table. */
  useTables?: boolean;
  serviceFlow?: ServiceFlow;
  /** Free plates staff may give: of one dish in an order, and of all dishes together (0 = no limit). */
  complimentary?: { perItem: number; perOrder: number };
}

export interface PosMenu {
  billing?: PosBilling;
  categories: { _id: string; name: string }[];
  items: PosMenuItem[];
}

export interface PosOrderSummary {
  _id: string;
  orderType: OrderType;
  tableId: string | null;
  customerName: string;
  status: OrderStatus;
  invoiceNumber: string | null;
  createdAt: string;
  itemCount: number;
  total: number;
  unsent: number;
  ready: number;
  source?: Order["source"];
  /** The guest left to pay at the counter: settled here, but no longer holding its table. */
  payAtCounter?: boolean;
  tableCode?: string | null;
}

/** Something the counter or the floor should know about (`GET /pos/alerts`): dishes ready to serve, a cancellation, a table asking. */
export interface StaffAlert {
  /** Changes when something new happens for the same order, so a device can tell what it has already shown. */
  key: string;
  kind: "ready" | "cancelled" | "request";
  at: string;
  orderId: string;
  tableId: string | null;
  tableCode: string | null;
  /** "Table 5", "Takeaway · Ravi", "Pickup #12". */
  title: string;
  detail: string;
  /** Plates for ready and cancelled dishes, unread messages for a request. */
  count: number;
  /** A "ready" entry whose dishes the kitchen already marked served (its last step has no Ready), so no Ready list holds them. */
  served?: boolean;
  /** The order is still running, so it can be opened. */
  open: boolean;
}

/** An order of the business day (running, billed, paid or cancelled), for the cashier's list to check and reprint. */
export interface PosTodayOrder {
  _id: string;
  orderType: OrderType;
  tableCode: string | null;
  /** The table's own state; null for takeaways and walk-in tables, which are never occupied. */
  tableStatus: TableStatus | null;
  customerName: string;
  hasPhone: boolean;
  status: OrderStatus;
  invoiceNumber: string | null;
  at: string;
  /** What is still to collect or was collected: 0 for a cancelled order. */
  total: number;
  /** For a cancelled order, what its bill was (0 when no bill had been made). */
  cancelledAmount?: number;
  paymentMethod: string;
  payAtCounter: boolean;
  source?: Order["source"];
  invoicePrintedAt: string | null;
  invoicePrintCount: number;
  /** The last KOT round sent, or null when nothing went to the kitchen. */
  lastKotRound: number | null;
  /** KOT token numbers of the order (one per round), or the kiosk pickup number. */
  tokens: number[];
  /** The dishes with what was chosen for each. */
  lines: PosTodayLine[];
  /** Dishes by how far they got: not sent, sent and waiting, being cooked, ready, served. */
  items: { total: number; unsent: number; waiting: number; preparing: number; ready: number; served: number; cancelled: number };
}

export interface PosTodayLine {
  name: string;
  quantity: number;
  status: OrderItemStatus;
  sent: boolean;
  token: number | null;
  jain: boolean;
  pack: boolean;
  free: boolean;
  freeQty?: number;
  options: string[];
  /** Spice choice and the guest's comment. */
  note: string;
  combo: string[];
}

export interface PosToday {
  since: string;
  orders: PosTodayOrder[];
  notPrinted: number;
}

export interface PosTable {
  _id: string;
  code: string;
  status: TableStatus;
  occupiedAt: string | null;
  captainId: string | null;
  captainName: string | null;
  areaId?: string | null;
  /** Walk-in table: never occupied, any number of orders can run on it at once. */
  isGuest?: boolean;
  /** A confirmed booking holding the table now or within half an hour (shown as Reserved). */
  reservation?: TableReservation | null;
  orders: PosOrderSummary[];
}

export interface PosFloor {
  tables: PosTable[];
  takeaways: PosOrderSummary[];
  areas?: Area[];
}

export type StockUnit =
  | "g"
  | "kg"
  | "ml"
  | "l"
  | "pcs"
  | "dozen"
  | "packet"
  | "box"
  | "bottle"
  | "can"
  | "tray"
  | "bunch";

export interface DisposableRule {
  stockItemId: string;
  orderTypes: ("dine-in" | "takeaway" | "delivery")[];
  per: "dish" | "order";
  quantity: number;
}

/** Where a stock item is listed in Inventory: the Stock tab (ingredient), Disposables or Vegetables. */
export type StockCategory = "ingredient" | "disposable" | "vegetable";

export interface StockItem {
  _id: string;
  /** `disposable` items (plates, cups, cutlery) are on the Disposables tab, `vegetable` ones on the Vegetables tab. */
  category?: StockCategory;
  name: string;
  unit: StockUnit;
  purchaseUnit: string;
  purchaseFactor: number;
  reorderLevel: number;
  avgCost: number;
  isActive: boolean;
  /** In the kitchen: what orders, stock counts and syncs work with. */
  onHand: number;
  /** In the godown, the backup store (0 until a godown is used). */
  godownOnHand: number;
  /** Kitchen and godown together. */
  totalOnHand: number;
  /** Running low: the kitchen's stock (`onHand`) is at or below the alert level; the godown is not counted. */
  low: boolean;
  /** Worth of the kitchen's stock, and of the godown's. */
  value: number;
  godownValue: number;
  /** The dishes whose recipe uses this item (a modifier option's extra names the option). */
  usedIn?: {
    foodItemId: string;
    name: string;
    isActive: boolean;
    quantity: number;
    key: boolean;
    modifier?: string;
  }[];
}

export type StockItemInput = Pick<
  StockItem,
  "name" | "unit" | "purchaseUnit" | "purchaseFactor" | "reorderLevel" | "isActive"
> & { category?: StockCategory };

export type StockMovementType =
  | "opening"
  | "purchase"
  | "consumption"
  | "reversal"
  | "wastage"
  | "adjustment"
  | "disposal"
  | "transfer";

/** Where stock is kept: the kitchen shelf (what orders use) or the godown, the backup store. */
export type StockStore = "kitchen" | "godown";

export type DisposalReason = "expired" | "spoiled" | "damaged" | "spilled" | "returned" | "other";

export interface DisposalRow {
  _id: string;
  store?: StockStore;
  stockItemId: string;
  name: string;
  unit: StockUnit;
  quantity: number;
  value: number;
  reason: DisposalReason;
  note: string;
  byName: string;
  createdAt: string;
}

export interface DisposalList {
  from: string;
  to: string;
  rows: DisposalRow[];
  totalValue: number;
}

export interface StockMovement {
  _id: string;
  stockItemId: string;
  type: StockMovementType;
  quantity: number;
  unitCost: number;
  store?: StockStore;
  orderId?: string | null;
  note?: string;
  byName?: string;
  createdAt: string;
}

export interface RecipeLine {
  stockItemId: string;
  quantity: number;
  key: boolean;
}

export interface RecipeModifierLine {
  groupName: string;
  label: string;
  stockItemId: string;
  quantity: number;
}

export interface RecipeRow {
  foodItemId: string;
  name: string;
  price: number;
  isActive: boolean;
  soldOutByStock: boolean;
  modifierGroups: ModifierGroup[];
  recipe: { lines: RecipeLine[]; modifierLines: RecipeModifierLine[] } | null;
  /** Worked out from the recipe at today's average stock cost; null without a recipe. */
  recipeCost: number | null;
  /** The owner's own cost per plate, typed by hand; null when not given. */
  manualCost: number | null;
  /** Which cost counts when a dish has both. */
  costMode: "recipe" | "manual";
  /** The cost in use (0 when neither is known), where it comes from, and what it is of the price. */
  cost: number;
  costSource: "recipe" | "manual" | null;
  costPercent: number | null;
}

export interface Vendor {
  _id: string;
  name: string;
  phone: string;
  gstin: string;
}

export interface PurchaseRecord {
  _id: string;
  vendorName: string;
  invoiceRef: string;
  purchasedAt: string;
  lines: {
    stockItemId: string;
    name: string;
    quantity: number;
    purchaseUnit: string;
    unitPrice: number;
    amount: number;
  }[];
  total: number;
  /** Where the goods were put (the kitchen when it says nothing). */
  store?: StockStore;
  byName?: string;
}

/** One item moved between the kitchen and the godown. */
export interface StockTransferRow {
  _id: string;
  transferId: string | null;
  stockItemId: string;
  name: string;
  unit: StockUnit;
  quantity: number;
  value: number;
  from: StockStore;
  to: StockStore;
  note: string;
  byName: string;
  createdAt: string;
}

export interface StockCountRecord {
  _id: string;
  countedAt: string;
  note: string;
  lines: {
    stockItemId: string;
    name: string;
    unit: StockUnit;
    expected: number;
    counted: number;
    variance: number;
    value: number;
  }[];
  varianceValue: number;
  byName?: string;
}

export interface UsageReport {
  from: string;
  to: string;
  lines: {
    stockItemId: string;
    name: string;
    unit: StockUnit;
    purchased: number;
    consumed: number;
    wasted: number;
    adjusted: number;
    consumedValue: number;
    wastedValue: number;
  }[];
  consumedValue: number;
  wastedValue: number;
}

export interface CustomerSummary {
  _id: string;
  phone: string;
  name: string;
  birthday: string;
  anniversary: string;
  visitCount: number;
  totalSpend: number;
  firstVisitAt: string | null;
  lastVisitAt: string | null;
  tags: string[];
  marketingConsent: boolean;
  points: number;
  pointsValue: number;
  expiringSoon: number;
}

export interface LoyaltySettings {
  enabled: boolean;
  pointsPer100: number;
  pointValue: number;
  minRedeem: number;
  expiryDays: number;
}

export interface BirthdaySmsSettings {
  enabled: boolean;
  /** Placeholders {name} and {restaurant} are substituted server-side before sending. */
  template: string;
}

export interface SmsTemplate {
  _id: string;
  name: string;
  message: string;
  createdAt: string;
  updatedAt: string;
}

export interface SmsCampaign {
  _id: string;
  message: string;
  recipientCount: number;
  sentCount: number;
  sentBy: string;
  createdAt: string;
}

export interface OrderCustomer {
  customer: CustomerSummary | null;
  redeem: { points: number; amount: number } | null;
  loyalty: Pick<LoyaltySettings, "enabled" | "pointValue" | "minRedeem">;
  credit?: { balance: number; creditLimit: number | null } | null;
}

export interface CreditEntry {
  _id: string;
  type: "charge" | "payment" | "reverse";
  amount: number;
  invoiceNumber?: string;
  method?: "cash" | "upi" | "card" | "online";
  reference?: string;
  note?: string;
  byName?: string;
  createdAt: string;
}

export interface CustomerCredit {
  balance: number;
  creditLimit: number | null;
  entries: CreditEntry[];
}

export interface CustomerDue {
  customerId: string;
  name: string;
  phone: string;
  creditLimit: number | null;
  balance: number;
  lastAt: string;
}

export interface LoyaltyEntry {
  _id: string;
  type: "earn" | "redeem" | "reverse" | "expire" | "adjust";
  points: number;
  note?: string;
  expiresAt?: string | null;
  createdAt: string;
}

export interface CustomerProfile {
  customer: CustomerSummary;
  orders: {
    _id: string;
    orderType: OrderType;
    status: OrderStatus;
    invoiceNumber: string | null;
    date: string;
    total: number | null;
    pointsUsed: number;
  }[];
  ledger: LoyaltyEntry[];
}

export interface BillShare {
  url: string;
  whatsappUrl: string;
  expiresAt: string;
  hasPhone: boolean;
}

export interface PublicBill {
  restaurant: {
    name: string;
    address: string;
    gstin: string;
    fssaiLicense: string;
    subText?: string;
    logoUrl: string;
    timezone: string;
  };
  order: {
    invoiceNumber: string;
    title: string;
    billedAt: string;
    customerName: string;
    customerPhone: string;
    customerGstin: string;
    /** Cafe flow: "Token 12", the number the guest collects the order by. */
    token?: string;
    orderType: OrderType;
    orderTypeText: string;
    placeOfSupply: string;
    sac: string;
    status: OrderStatus;
    voided: boolean;
    paymentMethod?: PaymentMethod;
    couponCode: string | null;
    payments: { label: string; amount: number; tendered: number | null; change: number }[];
    /** Money given back since it was paid; null while nothing was refunded. */
    refund?: { refunded: number; paid: number; net: number; state: "full" | "partial" } | null;
  };
  display: { headerOrder?: string[]; detailsOrder?: string[]; showUnitPrice: boolean; showJainTag: boolean; termsText: string; footerNote: string };
  items: {
    foodName: string;
    quantity: number;
    unitPrice: number;
    total: number;
    complimentary: boolean;
    freeQty?: number;
    /** Plates given back by refunds (the dish stays on the invoice, marked). */
    refundedQty?: number;
    isJain: boolean;
    /** Base price and each priced customization option, per plate; empty for a plain dish. */
    breakup?: { label: string; amount: number | null }[];
  }[];
  totals: InvoiceTotals;
}

export interface GstTotals {
  invoices: number;
  grossSales: number;
  discounts: number;
  serviceCharge: number;
  packaging: number;
  otherCharges: number;
  /** Manual corrections made before GST: already inside the taxable value. */
  taxAdjustment: number;
  taxableValue: number;
  gst: number;
  roundOff: number;
  /** Older manual corrections, added after tax. */
  adjustment: number;
  invoiceValue: number;
}

export interface GstInvoiceRow {
  orderId: string;
  invoiceNumber: string | null;
  legacy: boolean;
  billedAt: string | null;
  customerName: string;
  customerGstin: string;
  orderType: OrderType;
  status: "paid" | "unpaid" | "voided" | "cancelled";
  paymentMethod?: PaymentMethod;
  subtotal: number;
  discount: number;
  serviceCharge: number;
  packagingCharge: number;
  otherCharges: number;
  /** A manual correction made before GST (inside the taxable value), and its name. */
  taxAdjustment: number;
  adjustmentLabel: string;
  taxableValue: number;
  taxLines: { name: string; percent: number; amount: number }[];
  gst: number;
  roundOff: number;
  adjustment: number;
  grandTotal: number;
  placeOfSupply: string;
  sac: string;
}

export interface GstReport {
  from: string;
  to: string;
  gstin: string;
  summary: GstTotals;
  b2b: GstTotals;
  b2c: GstTotals;
  byComponent: { name: string; percent: number; taxableValue: number; amount: number; invoices: number }[];
  bySlab: { rate: number; taxableValue: number; gst: number; invoices: number }[];
  byDay: (GstTotals & { date: string })[];
  excluded: { voided: { count: number; value: number }; cancelled: { count: number; value: number } };
  refunds?: { count: number; amount: number };
  invoices: GstInvoiceRow[];
}

export type RefundReason =
  | "customer_cancelled"
  | "changed_item"
  | "wrong_item"
  | "quality_issue"
  | "item_unavailable"
  | "other";

export const REFUND_REASON_LABELS: Record<RefundReason, string> = {
  customer_cancelled: "Customer cancelled",
  changed_item: "Customer changed the item",
  wrong_item: "Wrong item served",
  quality_issue: "Quality issue",
  item_unavailable: "Item unavailable",
  other: "Other",
};

export type RefundMethod = "cash" | "upi" | "card" | "online" | "wallet";

export interface Refund {
  _id: string;
  orderId: string;
  invoiceNumber?: string;
  customerName: string;
  amount: number;
  method: RefundMethod;
  reason: RefundReason;
  note?: string;
  kind: "items" | "amount";
  items: { itemId: string; foodName: string; quantity: number; amount: number }[];
  createdByName: string;
  createdAt: string;
}

export interface RefundSummary {
  orderId: string;
  invoiceNumber: string | null;
  canRefund: boolean;
  paid: number;
  refunded: number;
  refundable: number;
  items: {
    _id: string;
    foodName: string;
    quantity: number;
    refundedQty: number;
    refundableQty: number;
    unitRefund: number;
  }[];
  refunds: Refund[];
}

export interface RefundList {
  refunds: Refund[];
  total: number;
  count: number;
  byMethod: Partial<Record<RefundMethod, number>>;
}

export interface BookingSettings {
  enabled: boolean;
  openTime: string; // "HH:mm"
  closeTime: string; // "HH:mm"
  slotMinutes: number;
  /** Guests booking online can pick a date up to this many days ahead. */
  maxDaysAhead?: number;
  /** Guests can't book a slot that starts sooner than this many minutes from now. */
  minNoticeMinutes?: number;
  /** The largest party guests can book online. */
  maxPartySize?: number;
  /** The POS shows a Bookings button and seats bookings (default on). */
  showInPos?: boolean;
}

/** One row of the POS Bookings list (`GET /pos/bookings`). */
export interface PosBooking {
  _id: string;
  customerName: string;
  phone: string;
  phoneDisplay: string;
  partySize: number;
  bookingDate: string;
  slotStart: string;
  slotEnd: string;
  status: "pending" | "confirmed" | "seated";
  notes: string;
  createdByName: string;
  tableId: string | null;
  tableCode: string | null;
  seatedAt: string | null;
  /** The time has come and the guests are not seated yet. */
  late: boolean;
}

export interface PosBookings {
  enabled: boolean;
  showInPos: boolean;
  today: string;
  bookings: PosBooking[];
  /** Today's bookings still to seat whose time has not ended (the header badge). */
  todayCount: number;
}

export interface PosSeatResult {
  booking: { _id: string; customerName: string; status: string };
  table: { _id: string; code: string };
  guest: { customerName: string; customerPhone: string; members: number };
}

export type BookingStatus = "pending" | "confirmed" | "seated" | "cancelled" | "no_show";

export interface Booking {
  _id: string;
  customerName: string;
  phone: string;
  phoneDisplay?: string;
  partySize: number;
  bookingDate: string; // "YYYY-MM-DD"
  slotStart: string;
  slotEnd: string;
  tableId: string | null;
  tableCode?: string | null;
  status: BookingStatus;
  notes: string;
  createdByName?: string;
  confirmedAt: string | null;
  seatedAt: string | null;
  cancelledAt: string | null;
  cancelReason: string;
  createdAt: string;
  updatedAt: string;
}

/** A booking in the admin Requests, Upcoming or History list. */
export interface BrowsedBooking extends Booking {
  /** What happened: its status, or not_seated when its time ended while pending or confirmed. */
  outcome: BookingStatus | "not_seated";
  /** Its time has started and it is not seated yet. */
  late: boolean;
}

export type BookingsView = "requests" | "upcoming" | "history";

export interface BookingsBrowse {
  view: BookingsView;
  today: string;
  from: string | null;
  to: string | null;
  total: number;
  hasMore: boolean;
  counts: { requests: number; upcoming: number };
  bookings: BrowsedBooking[];
}

export interface BookingAvailabilitySlot {
  slotStart: string; // "HH:mm"
  slotEnd: string;
  available: boolean;
  remaining: number;
  /** Why it can't be booked: all tables taken, too soon, already passed, or the date is out of range. */
  reason?: "full" | "too_soon" | "past" | "too_far" | null;
}

export interface BookingsForDate {
  date: string;
  bookings: Booking[];
}

export type DishClass = "star" | "workhorse" | "puzzle" | "dog" | "unknown";

export interface DishInsight {
  foodItemId: string;
  name: string;
  category: string;
  isActive: boolean;
  quantity: number;
  revenue: number;
  avgPrice: number;
  cost: number | null;
  margin: number | null;
  marginPercent: number | null;
  totalMargin: number | null;
  mixPercent: number;
  popular: boolean;
  profitable: boolean | null;
  class: DishClass;
}

export interface MenuEngineeringReport {
  days: number;
  /** The business dates the report covers, "YYYY-MM-DD". */
  from?: string;
  to?: string;
  /** The part of the day the report keeps to, or null for the whole day. */
  hours?: HourRange | null;
  since: string;
  totals: { quantity: number; revenue: number; margin: number; dishesWithoutRecipe: number };
  thresholds: { popularityMixPercent: number; avgMargin: number | null };
  counts: Record<DishClass, number>;
  dishes: DishInsight[];
}

/** A dish a customization option was picked with (GET /analytics/menu-engineering/options). */
export interface OptionDish {
  key: string;
  name: string;
  plates: number;
  dishPlates: number;
  sharePercent: number;
  extra: number;
}

/** One customization option (group + label) and how it sold. */
export interface OptionInsight {
  key: string;
  group: string;
  label: string;
  plates: number;
  extra: number;
  priceDelta: number;
  dishPlates: number;
  sharePercent: number;
  orders: number;
  dishes: OptionDish[];
}

export interface CustomizationOptionsReport {
  days: number;
  from: string;
  to: string;
  hours: HourRange | null;
  totals: { options: number; plates: number; extra: number; platesWithOptions: number; totalPlates: number };
  options: OptionInsight[];
  /** Options on today's active dishes that nobody picked in the period. */
  neverPicked: { key: string; group: string; label: string; priceDelta: number; dishes: string[] }[];
}

/** A part of the day, from `fromHour`:00 up to (not including) `toHour`:00; it passes midnight when toHour <= fromHour. */
export interface HourRange {
  fromHour: number;
  toHour: number;
}

export interface HourlyDish {
  /** The dish's id, or "name:<dish name>" for a dish no longer on the menu. */
  key: string;
  name: string;
  category: string;
  quantity: number;
  revenue: number;
  /** Plates per hour of the day ("0" to "23"), only the hours that had some. */
  byHour: Record<string, number>;
  peakHour: number | null;
}

export interface DishesByHourReport {
  days: number;
  from: string;
  to: string;
  timezone: string;
  hours: HourRange | null;
  activeHours: number[];
  byHour: { hour: number; quantity: number; revenue: number; orders: number }[];
  totals: { quantity: number; revenue: number; dishes: number };
  dishes: HourlyDish[];
}

export interface MenuRecommendations {
  popular: string[];
  pairs: Record<string, string[]>;
}

export type GatewayProvider = "razorpay" | "paytm";

export interface PaymentGatewaySettings {
  /** Which gateway takes the online payments. */
  provider: GatewayProvider;
  enabled: boolean;
  keyId: string;
  hasKeySecret: boolean;
  hasWebhookSecret: boolean;
  paytm: { mid: string; website: string; environment: "staging" | "production"; hasKey: boolean };
  secretsUnreadable: boolean;
}

export interface PaymentGatewaySettingsInput {
  enabled?: boolean;
  provider?: GatewayProvider;
  keyId?: string;
  keySecret?: string;
  webhookSecret?: string;
  paytmMid?: string;
  paytmKey?: string;
  paytmWebsite?: string;
  paytmEnvironment?: "staging" | "production";
}

/** What Razorpay Checkout needs to open for one order (amount in paise). */
export interface RazorpayOnlineCheckout {
  provider: "razorpay";
  keyId: string;
  gatewayOrderId: string;
  amount: number;
  currency: "INR";
  name: string;
  description: string;
  prefill: { name: string; contact: string };
}

/** What Paytm Checkout needs to open for one order (amount in paise): the order was started on Paytm already. */
export interface PaytmOnlineCheckout {
  provider: "paytm";
  mid: string;
  /** Paytm's server for this account (staging or production), where the checkout script comes from. */
  host: string;
  gatewayOrderId: string;
  txnToken: string;
  amount: number;
  currency: "INR";
  name: string;
  description: string;
  prefill: { name: string; contact: string };
}

export type OnlineCheckout = RazorpayOnlineCheckout | PaytmOnlineCheckout;

export type PaymentAttemptStatus = "created" | "processing" | "paid" | "mismatch" | "duplicate";

/** A Paytm UPI QR made for one bill: the picture to show, the amount in paise and when Paytm stops taking it. */
export interface PaytmBillQr {
  gatewayOrderId: string;
  amount: number;
  expiresAt: string;
  image: string;
}

/** What Paytm says about a bill's QR: paid (the bill is settled), still waiting, or expired. */
export interface PaytmQrCheck {
  status: PaymentAttemptStatus | "waiting" | "expired";
  /** Why the guest's last try failed, when it did. */
  message: string | null;
}

export interface PaymentAttempt {
  _id: string;
  orderId: string;
  gatewayOrderId: string;
  amount: number;
  status: PaymentAttemptStatus;
  paymentId?: string;
  method?: string;
  note?: string;
  updatedAt: string;
}

export interface KioskSettings {
  eatIn: boolean;
  takeaway: boolean;
  payAtCounter: boolean;
  idleSeconds: number;
}

export interface KioskDevice {
  _id: string;
  name: string;
  paired: boolean;
  online: boolean;
  lastSeenAt: string | null;
  pairingExpiresAt: string | null;
}

export interface KioskPairingCode {
  deviceId: string;
  name: string;
  pairingCode: string;
  expiresAt: string;
}

export interface KioskConfig {
  device: { name: string };
  restaurant: { name: string; logoUrl: string; heroImages: string[] };
  settings: KioskSettings;
  onlinePayment: boolean;
}

export interface PickupBoard {
  restaurantName: string;
  logoUrl: string;
  preparing: number[];
  ready: number[];
}
