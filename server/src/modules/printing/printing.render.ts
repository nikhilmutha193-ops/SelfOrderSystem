import { baseUnitPrice, mergeBillLines, priceBreakup, billedItems, refundLabel } from "../../utils/billLines";
import { freeLabel } from "../../utils/complimentaryLimits";
import { refundInfoOf, refundTitleSuffix } from "../../utils/refundInfo";
import { IOrder, IPayment } from "../../models/Order";
import { IOrderItem } from "../../models/OrderItem";
import { IRestaurant } from "../../models/Restaurant";
import { charsPerLine, EscPos } from "../../utils/escpos";
import { qrBitmap, type Bitmap } from "../../utils/escposImage";
import { adjustmentName, InvoiceTotals } from "../../utils/invoice";
import { DETAIL_FIELDS, HEADER_FIELDS, invoiceDisplayName, invoiceSubtext, orderFields } from "../../utils/invoiceFields";
import { mergeKotLines, serveWhenTag } from "../../utils/kotLines";
import { billPhone } from "../../utils/phone";
import { paperKeyFor, resolveInvoiceLayout, resolveKotLayout, TextSize } from "../../utils/printLayout";

const PAYMENT_NAMES: Record<string, string> = {
  cash: "Cash",
  upi: "UPI",
  card: "Card",
  online: "Online",
  wallet: "Wallet",
};

function money(n: number): string {
  return n.toFixed(2);
}

function stamp(date: Date, timeZone: string | undefined): string {
  return date.toLocaleString("en-IN", {
    timeZone: timeZone || "Asia/Kolkata",
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/** The shop name and the token stand one step above the header size, the address lines one step below it. */
function bump(size: TextSize): TextSize {
  return size === "small" ? "normal" : "large";
}

function lower(size: TextSize): TextSize {
  return size === "large" || size === "medium" ? "normal" : "small";
}

/** A line (or wrapped lines) in one text size, then back to normal. */
function put(p: EscPos, value: string, size: TextSize, bold = false) {
  p.textSize(size).bold(bold);
  for (const part of value.split("\n")) if (part.trim()) p.wrapped(part.trim(), p.columns(size));
  p.bold(false).textSize("normal");
}

/** The full date and time, as on the PDF invoice. */
function fullStamp(date: Date, timeZone: string | undefined): string {
  return date.toLocaleString("en-IN", {
    timeZone: timeZone || "Asia/Kolkata",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export interface KotTicket {
  restaurant: Pick<IRestaurant, "name" | "timezone" | "kotSettings">;
  orderLabel: string;
  customerName?: string;
  tokenNumber: number | null;
  round: number;
  stationName?: string;
  categoryName?: string;
  items: Pick<IOrderItem, "foodName" | "quantity" | "modifiers" | "note" | "isJain" | "serveWhen" | "isPacked" | "components">[];
  printedAt: Date;
  paperWidth: 58 | 80;
  reprint?: boolean;
  /** The ticket holds one dish of its round, not all of it. */
  itemOnly?: boolean;
  /** "Ticket 2 of 4" when the round's dishes are on several tickets, some of them one dish each. */
  ticketOf?: string;
}

export function renderKot(ticket: KotTicket): Buffer {
  const settings = ticket.restaurant.kotSettings;
  const { show, fonts } = resolveKotLayout(settings, paperKeyFor(ticket.paperWidth));
  const p = new EscPos(charsPerLine(ticket.paperWidth));
  p.align("center");
  if (show.restaurantName) put(p, settings?.displayName?.trim() || ticket.restaurant.name, fonts.name, true);
  if (show.restaurantName && settings?.subText?.trim()) put(p, settings.subText.trim(), fonts.subtext);
  if (show.header) put(p, settings?.headerText || "Kitchen Order Ticket", fonts.header, true);
  if (ticket.reprint) p.line(ticket.itemOnly ? "*** REPRINT: 1 ITEM ***" : "*** REPRINT ***");
  if (show.token && ticket.tokenNumber != null) put(p, `TOKEN ${ticket.tokenNumber}`, fonts.token, true);
  if (ticket.ticketOf) p.line(ticket.ticketOf);
  if (show.station && ticket.stationName) put(p, ticket.stationName.toUpperCase(), fonts.header, true);
  if (show.station && ticket.categoryName) put(p, ticket.categoryName.toUpperCase(), fonts.header, true);
  p.align("left").divider();
  if (show.orderInfo) put(p, ticket.orderLabel, fonts.orderInfo, true);
  if (show.customerName && ticket.customerName) put(p, `Guest: ${ticket.customerName}`, fonts.orderInfo);
  if (show.dateTime) p.row(`Round ${ticket.round}`, stamp(ticket.printedAt, ticket.restaurant.timezone));
  else p.line(`Round ${ticket.round}`);
  p.divider();

  for (const item of mergeKotLines(ticket.items)) {
    const jain = show.tags && item.isJain ? " (JAIN)" : "";
    const pack = show.tags && item.isPacked ? " (PACK)" : "";
    put(p, `${item.quantity} x ${item.foodName}${jain}${pack}${serveWhenTag(item.serveWhen)}`, fonts.items, true);
    const extras = [...(item.modifiers ?? []).map((m) => m.label), item.note].filter(Boolean);
    if (show.notes && extras.length) put(p, `   > ${extras.join(", ")}`, fonts.notes);
    if (show.comboParts) {
      for (const part of item.components ?? []) put(p, `   - ${part.quantity * item.quantity} x ${part.name}`, fonts.notes);
    }
  }

  p.divider();
  const count = ticket.items.reduce((sum, i) => sum + i.quantity, 0);
  if (show.itemCount) p.line(`${count} item${count === 1 ? "" : "s"}`);
  if (show.footer && settings?.footerNote) {
    p.align("center");
    put(p, settings.footerNote, fonts.footer);
    p.align("left");
  }
  return p.cut().toBuffer();
}

export interface BillTicket {
  restaurant: Pick<
    IRestaurant,
    "name" | "address" | "gstin" | "fssaiLicense" | "timezone" | "invoiceSettings" | "billingSettings"
  >;
  order: Pick<
    IOrder,
    | "invoiceNumber"
    | "billedAt"
    | "checkinTime"
    | "customerName"
    | "customerPhone"
    | "customerGstin"
    | "orderType"
    | "status"
    | "couponCode"
    | "manualDiscount"
  > &
    Partial<Pick<IOrder, "refundedTotal" | "voidedAt">> & { payments?: IPayment[] };
  orderLabel: string;
  items: (Pick<IOrderItem, "foodName" | "quantity" | "total" | "status" | "complimentary" | "freeQty"> &
    Partial<Pick<IOrderItem, "unitPrice" | "isJain" | "cancelReason" | "refundedQty">>)[];
  /** Cafe flow: the token the guest collects the order by, printed large under the invoice number. */
  tokenText?: string;
  totals: InvoiceTotals;
  upiLink?: string | null;
  /** Set when `upiLink` is a Paytm QR made for this bill: when Paytm stops taking it ("10:45 pm"). */
  upiValidTill?: string | null;
  /** The restaurant logo, already shrunk for this paper; printed at the top when the invoice layout shows it. */
  logo?: Bitmap | null;
  paperWidth: 58 | 80;
  openDrawer?: boolean;
}

export function renderBill(ticket: BillTicket): Buffer {
  const { restaurant, order, totals } = ticket;
  const { show, fonts } = resolveInvoiceLayout(restaurant.invoiceSettings, paperKeyFor(ticket.paperWidth));
  const p = new EscPos(charsPerLine(ticket.paperWidth));
  p.align("center");
  if (show.logo && ticket.logo) p.image(ticket.logo).feed(1);
  // Same order as the PDF invoice: a big shop name, the address lines small, then the title and a bold token.
  const small = lower(fonts.header);
  // The lines come in the order chosen in Settings > Invoice; the name may be written on several lines.
  for (const field of orderFields(restaurant.invoiceSettings?.headerOrder, HEADER_FIELDS)) {
    if (field === "name") {
      if (show.restaurantName) put(p, invoiceDisplayName(restaurant), fonts.name, true);
    } else if (field === "subtext") {
      if (show.restaurantName && invoiceSubtext(restaurant)) put(p, invoiceSubtext(restaurant), fonts.subtext);
    } else if (field === "address") {
      if (show.address && restaurant.address) put(p, restaurant.address, small);
    } else if (field === "gstin") {
      if (show.gstin && restaurant.gstin) put(p, `GSTIN: ${restaurant.gstin}`, small);
    } else if (field === "fssai") {
      if (show.fssai && restaurant.fssaiLicense) put(p, `FSSAI Reg. No: ${restaurant.fssaiLicense}`, small);
    } else if (field === "title") {
      p.feed(1);
      put(
        p,
        order.invoiceNumber ? `Tax Invoice${refundTitleSuffix(refundInfoOf(order))}` : "Bill Preview",
        fonts.header
      );
    } else if (field === "token") {
      if (show.token && ticket.tokenText) put(p, ticket.tokenText.toUpperCase(), bump(fonts.header), true);
    }
  }
  p.align("left").divider();

  const d = fonts.details;
  for (const field of orderFields(restaurant.invoiceSettings?.detailsOrder, DETAIL_FIELDS)) {
    if (field === "invoiceNumber") {
      if (show.invoiceNumber && order.invoiceNumber) put(p, `Invoice No: ${order.invoiceNumber}`, d);
    } else if (field === "dateTime") {
      if (show.dateTime) put(p, `Date: ${fullStamp(order.billedAt ?? order.checkinTime, restaurant.timezone)}`, d);
    } else if (field === "orderType") {
      if (show.orderType) put(p, `Order: ${ticket.orderLabel}`, d);
    } else if (field === "customer") {
      if (show.customerName) {
        const phone =
          show.customerPhone && order.customerPhone ? ` (${billPhone(order.customerPhone, restaurant.invoiceSettings)})` : "";
        put(p, `Customer: ${order.customerName}${phone}`, d);
      } else if (show.customerPhone && order.customerPhone) {
        put(p, `Phone: ${billPhone(order.customerPhone, restaurant.invoiceSettings)}`, d);
      }
    } else if (field === "customerGstin") {
      if (show.customerGstin && order.customerGstin) put(p, `Customer GSTIN: ${order.customerGstin}`, d);
    }
  }
  p.divider();

  // The same table as the PDF invoice: Item, Qty, Total.
  const itemCols = p.columns(fonts.items);
  p.textSize(fonts.items).bold(true);
  const withPrice = show.unitPrice;
  p.table("Item", "Qty", withPrice ? "Price" : null, "Total", itemCols);
  p.bold(false).divider("-", itemCols);
  for (const item of mergeBillLines(billedItems(ticket.items))) {
    const tag = show.tags && item.isJain ? " (Jain)" : "";
    const unit =
      item.unitPrice !== undefined ? baseUnitPrice({ ...item, unitPrice: item.unitPrice }) : item.quantity ? item.total / item.quantity : item.total;
    p.table(
      `${item.foodName}${tag}${freeLabel(item)}${refundLabel(item)}`,
      String(item.quantity),
      withPrice ? money(unit) : null,
      money(item.total),
      itemCols
    );
    // Options that change the price: the base price and each option's extra, per plate.
    for (const part of priceBreakup(item)) {
      if (withPrice) p.table(`  ${part.amount !== null ? "+ " : ""}${part.label}`, "", part.amount === null ? "" : money(part.amount), "", itemCols);
      else p.table(`  ${part.label}${part.amount === null ? "" : ` ${money(part.amount)}`}`, "", null, "", itemCols);
    }
    // The mark is on the dish's own line on the invoice; the kitchen ticket never shows it.
  }
  p.textSize("normal").divider();

  const cols = p.columns(fonts.totals);
  p.textSize(fonts.totals);
  p.row("Subtotal", money(totals.subtotal), cols);
  if (show.discounts) {
    if ((totals.couponDiscount ?? 0) > 0)
      p.row(`Coupon ${order.couponCode ?? ""}`.trim(), `-${money(totals.couponDiscount)}`, cols);
    if ((totals.manualDiscount ?? 0) > 0) p.row("Discount", `-${money(totals.manualDiscount)}`, cols);
    if ((totals.loyaltyDiscount ?? 0) > 0) p.row("Loyalty points", `-${money(totals.loyaltyDiscount)}`, cols);
  }
  if (show.charges) {
    if ((totals.serviceCharge ?? 0) > 0)
      p.row(`Service charge ${totals.serviceChargePercent}%`, money(totals.serviceCharge), cols);
    if ((totals.packagingCharge ?? 0) > 0) p.row("Packaging", money(totals.packagingCharge), cols);
    for (const extra of totals.extraCharges ?? []) p.row(extra.name, money(extra.amount), cols);
  }
  // A correction made by hand always prints under its own name: the total would not add up without it.
  const adjustmentRow = () =>
    p.row(adjustmentName(totals.adjustmentLabel), `${totals.adjustment > 0 ? "+" : "-"}${money(Math.abs(totals.adjustment))}`, cols);
  if ((totals.adjustment ?? 0) !== 0 && totals.adjustmentBeforeTax) adjustmentRow();
  if (show.taxBreakdown) {
    p.row("Taxable value", money(totals.taxableAmount), cols);
    for (const tax of totals.taxLines) p.row(`${tax.name} ${tax.percent}%`, money(tax.amount), cols);
  }
  if (show.roundOff && totals.roundOff !== 0)
    p.row("Round off", `${totals.roundOff > 0 ? "+" : ""}${money(totals.roundOff)}`, cols);
  // An adjustment saved before 27 December 2026 was added after tax and round off.
  if ((totals.adjustment ?? 0) !== 0 && !totals.adjustmentBeforeTax) adjustmentRow();
  p.textSize("normal");

  const total = fonts.grandTotal;
  p.textSize(total).bold(true).row(order.status === "billed" && totals.grandTotal > 0 ? "Amount Payable" : "Grand Total", `Rs.${money(totals.grandTotal)}`, p.columns(total)).bold(false).textSize("normal");

  if (show.payments) {
    p.textSize(fonts.totals);
    for (const payment of (order.payments ?? []).filter((p) => p.amount > 0)) {
      p.row(`Paid by ${PAYMENT_NAMES[payment.method] ?? payment.method}`, money(payment.amount), cols);
      if (payment.change) p.row("Change", money(payment.change), cols);
    }
    p.textSize("normal");
  }

  // Money given back after payment: the invoice above stays as it was billed, this says what came back.
  const refund = refundInfoOf(order);
  if (refund) {
    p.textSize(fonts.totals).bold(true);
    p.row(refund.state === "full" ? "Refunded (all)" : "Refunded", `-${money(refund.refunded)}`, cols);
    p.bold(false).row("Net received", money(refund.net), cols).textSize("normal");
  }

  // Nothing to pay (every dish complimentary): no payment QR.
  if (show.upiQr && ticket.upiLink && order.status === "billed" && totals.grandTotal > 0) {
    p.divider().align("center").line(`Scan to pay Rs.${money(totals.grandTotal)}`);
    p.image(qrBitmap(ticket.upiLink, ticket.paperWidth === 58 ? 240 : 300));
    if (ticket.upiValidTill) p.line(`QR valid till ${ticket.upiValidTill}`);
    p.align("left");
  }

  const terms = restaurant.invoiceSettings?.termsText;
  if (show.terms && terms) {
    p.divider();
    put(p, terms, fonts.footer);
  }
  const footer = restaurant.invoiceSettings?.footerNote;
  if (show.footer && footer) {
    p.divider().align("center");
    put(p, footer, fonts.footer);
    p.align("left");
  }
  if (ticket.openDrawer) p.openDrawer();
  return p.cut().toBuffer();
}

export function renderTestPage(printerName: string, paperWidth: 58 | 80): Buffer {
  const p = new EscPos(charsPerLine(paperWidth));
  p.align("center").bold(true).size(true).line("TEST PRINT").size(false).bold(false);
  p.line(printerName)
    .line(new Date().toLocaleString("en-IN", { timeZone: "Asia/Kolkata" }))
    .divider();
  p.align("left").line("If you can read this, SelfOrder can").line("print to this printer.");
  return p.cut().toBuffer();
}
