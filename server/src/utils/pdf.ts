import { baseUnitPrice, mergeBillLines, priceBreakup, billedItems, refundLabel } from "./billLines";
import { freeLabel } from "./complimentaryLimits";
import { refundInfoOf, refundTitleSuffix } from "./refundInfo";
import dns from "dns/promises";
import net from "net";
import { Response } from "express";
import PDFDocument from "pdfkit";
import QRCode from "qrcode";

import { IOrder } from "../models/Order";
import { IOrderItem } from "../models/OrderItem";
import { IRestaurant, PrintPaperSize } from "../models/Restaurant";
import { mergeKotLines, serveWhenTag } from "./kotLines";
import { adjustmentName, InvoiceTotals } from "./invoice";
import { splitKotTickets } from "./kotGroups";
import { DEFAULT_SAC } from "./invoiceNumber";
import { DETAIL_FIELDS, HEADER_FIELDS, invoiceDisplayName, invoiceSubtext, orderFields } from "./invoiceFields";
import { orderTokenText } from "./orderToken";
import { billPhone } from "./phone";
import {
  InvoiceFontKey,
  KotFontKey,
  paperKeyFor,
  resolveInvoiceLayout,
  resolveKotLayout,
  TextSize,
} from "./printLayout";
import { describeError, logger } from "./logger";
import { publicKeyFromUrl, putObject, readPublicFile } from "./objectStore";

interface Column {
  text: string;
  width: number;
  align?: "left" | "right" | "center";
}

interface OrdersReportRow {
  customer: string;
  type: string;
  checkin: string;
  status: string;
  payment: string;
  total: number;
}

const MAX_LOGO_BYTES = 5 * 1024 * 1024;

async function isPublicHttpUrl(rawUrl: string): Promise<boolean> {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return false;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return false;

  let addresses: string[];
  try {
    const records = await dns.lookup(url.hostname, { all: true, verbatim: true });
    addresses = records.map((r) => r.address);
  } catch {
    return false;
  }
  if (addresses.length === 0) return false;

  return addresses.every((address) => {
    const type = net.isIP(address);
    if (type === 4) return isPublicIPv4(address);
    if (type === 6) return isPublicIPv6(address);
    return false;
  });
}

function isPublicIPv4(address: string): boolean {
  const parts = address.split(".").map(Number);
  if (parts.length !== 4 || parts.some((p) => Number.isNaN(p))) return false;
  const [a, b] = parts;
  if (a === 10) return false;
  if (a === 127) return false;
  if (a === 0) return false;
  if (a === 169 && b === 254) return false;
  if (a === 172 && b >= 16 && b <= 31) return false;
  if (a === 192 && b === 168) return false;
  if (a === 100 && b >= 64 && b <= 127) return false;
  return true;
}

function isPublicIPv6(address: string): boolean {
  const normalized = address.toLowerCase();
  if (normalized === "::1") return false;
  if (normalized.startsWith("fe80:") || normalized.startsWith("fc") || normalized.startsWith("fd")) return false;
  if (normalized.startsWith("::ffff:")) return isPublicIPv4(normalized.replace("::ffff:", ""));
  return true;
}

const PAPER_WIDTH: Record<PrintPaperSize, number> = {
  thermal58: 164,
  thermal80: 227,
  a5: 420,
  a4: 595,
};

const FIXED_PAPER_HEIGHT: Partial<Record<PrintPaperSize, number>> = {
  a5: 595,
  a4: 842,
};

const THERMAL_MIN_HEIGHT = 80;

const THERMAL_MAX_HEIGHT = 2200;

function isThermal(paperSize: PrintPaperSize): boolean {
  return paperSize === "thermal58" || paperSize === "thermal80";
}

const SIZE_SCALE: Record<TextSize, number> = { small: 0.85, normal: 1, medium: 1.1, large: 1.2 };

async function renderToPaper(
  res: Response,
  filename: string,
  paperSize: PrintPaperSize,
  render: (doc: PDFKit.PDFDocument, x0: number, usableWidth: number) => void | number,
  archive?: (pdf: Buffer) => Promise<void>
): Promise<void> {
  const width = PAPER_WIDTH[paperSize];
  // A thermal roll prints edge to edge apart from the printer's own unprintable strip, so its margins are kept
  // small; a page (A5, A4) keeps the usual margin.
  const margins = isThermal(paperSize)
    ? { top: 6, bottom: 6, left: 8, right: 8 }
    : { top: 30, bottom: 30, left: 30, right: 30 };
  const usableWidth = width - margins.left - margins.right;

  let height = FIXED_PAPER_HEIGHT[paperSize];
  if (height === undefined) {
    const measureDoc = new PDFDocument({ size: [width, THERMAL_MAX_HEIGHT], margins, bufferPages: true });
    // A render over several pages (one ticket each) reports its tallest page; otherwise the last position counts.
    const tallest = render(measureDoc, margins.left, usableWidth);
    const used = typeof tallest === "number" ? tallest : measureDoc.y;
    height = Math.min(THERMAL_MAX_HEIGHT, Math.max(THERMAL_MIN_HEIGHT, Math.ceil(used + margins.bottom)));
  }

  const pdf = await new Promise<Buffer>((resolve, reject) => {
    const doc = new PDFDocument({ size: [width, height], margins });
    const chunks: Buffer[] = [];
    doc.on("data", (chunk: Buffer) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
    render(doc, margins.left, usableWidth);
    doc.end();
  });

  if (archive) {
    try {
      await archive(pdf);
    } catch (err) {
      logger.error("pdf: archive failed", { filename, ...describeError(err) }); // a storage outage shouldn't block printing
    }
  }

  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `inline; filename="${filename}"`);
  res.end(pdf);
}

export interface LogoLoad {
  buffer: Buffer | null;
  /** Why there is no logo to print, in words the owner can act on; null when it loaded (or none is set). */
  problem: string | null;
}

/** PNG and JPEG are the only pictures the PDF and the thermal printer can draw. */
function imageKind(buffer: Buffer): "png" | "jpeg" | "webp" | "gif" | "svg" | "other" {
  if (buffer.length > 8 && buffer.readUInt32BE(0) === 0x89504e47) return "png";
  if (buffer.length > 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return "jpeg";
  const head = buffer.subarray(0, 16).toString("latin1");
  if (head.startsWith("RIFF") && head.slice(8, 12) === "WEBP") return "webp";
  if (head.startsWith("GIF8")) return "gif";
  if (/<svg|<\?xml/i.test(buffer.subarray(0, 256).toString("utf8"))) return "svg";
  return "other";
}

/**
 * Loads the restaurant logo for invoices and kitchen tickets. A logo this server saved is read straight from storage
 * (R2 or local disk); only a link to another site is downloaded. When it can't be used the reason is kept and logged,
 * so a printout without its logo can be explained (Settings -> Invoice shows it).
 */
export async function loadLogo(logoUrl?: string): Promise<LogoLoad> {
  if (!logoUrl) return { buffer: null, problem: null };
  let buffer: Buffer | null = null;
  let problem: string | null = null;
  try {
    buffer = await readPublicFile(logoUrl);
    if (!buffer && publicKeyFromUrl(logoUrl)) problem = "the logo file is missing from storage: upload the logo again";
    if (!buffer && !problem) {
      if (!/^https?:\/\//i.test(logoUrl)) problem = "the logo link is not a picture address: upload the logo again";
      else if (!(await isPublicHttpUrl(logoUrl))) problem = "the logo link points to a private or unknown address";
      else {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 10000);
        try {
          const response = await fetch(logoUrl, { signal: controller.signal, redirect: "error" });
          if (!response.ok) problem = `the logo link answered ${response.status}: upload the logo here instead`;
          else {
            const contentLength = Number(response.headers.get("content-length") || "0");
            if (contentLength > MAX_LOGO_BYTES) problem = "the logo is larger than 5 MB";
            else buffer = Buffer.from(await response.arrayBuffer());
          }
        } finally {
          clearTimeout(timeout);
        }
      }
    }
  } catch (err) {
    problem = `the logo could not be read (${err instanceof Error ? err.message : "unknown error"})`;
    buffer = null;
  }
  if (buffer && buffer.byteLength > MAX_LOGO_BYTES) {
    problem = "the logo is larger than 5 MB";
    buffer = null;
  }
  if (buffer) {
    const kind = imageKind(buffer);
    if (kind !== "png" && kind !== "jpeg") {
      problem = `the logo is a ${kind === "other" ? "file type" : kind.toUpperCase()} picture that printers can't use: upload it as PNG or JPEG`;
      buffer = null;
    }
  }
  if (problem) logger.warn("logo: not printed", { logoUrl, problem });
  return { buffer, problem };
}

export async function resolveLogoBuffer(logoUrl?: string): Promise<Buffer | null> {
  return (await loadLogo(logoUrl)).buffer;
}

function drawLogo(doc: PDFKit.PDFDocument, logo: Buffer, x0: number, usableWidth: number): void {
  const size = Math.min(64, usableWidth);
  const x = x0 + (usableWidth - size) / 2;
  try {
    doc.image(logo, x, doc.y, { width: size, height: size });
    doc.y += size + 8;
  } catch {
    // Not a decodable image (e.g. unsupported format) - skip it.
  }
}

function drawSeparator(doc: PDFKit.PDFDocument, x0: number, width: number, dashed = false): void {
  const y = doc.y;
  if (dashed) doc.dash(2, { space: 2 });
  doc
    .moveTo(x0, y)
    .lineTo(x0 + width, y)
    .lineWidth(0.75)
    .strokeColor("#000000")
    .stroke();
  if (dashed) doc.undash();
  doc.y = y + 6;
}

function drawRow(doc: PDFKit.PDFDocument, x0: number, y: number, cols: Column[], bold = false): number {
  doc.font(bold ? "Helvetica-Bold" : "Helvetica");
  let rowHeight = 0;
  let x = x0;
  for (const col of cols) {
    rowHeight = Math.max(rowHeight, doc.heightOfString(col.text, { width: col.width, align: col.align || "left" }));
    x += col.width;
  }
  x = x0;
  for (const col of cols) {
    doc.text(col.text, x, y, { width: col.width, align: col.align || "left" });
    x += col.width;
  }
  doc.font("Helvetica");
  return y + rowHeight;
}

export function invoiceTitle(order: IOrder): string {
  if (!order.invoiceNumber || order.status === "open") return "Bill preview (not a tax invoice)";
  if (order.voidedAt) return "Tax Invoice - VOIDED";
  if (order.status === "cancelled") return "Tax Invoice - CANCELLED";
  // A refund does not cancel the invoice: it keeps its number and totals, and says what was given back.
  return `Tax Invoice${refundTitleSuffix(refundInfoOf(order))}`;
}

export function orderTypeText(order: IOrder): string {
  if (order.orderType === "takeaway") return "Take away";
  if (order.orderType === "delivery") return `Delivery (${order.deliveryProvider || "Other"})`;
  return "Dine-in";
}

export const PAYMENT_LABELS: Record<string, string> = {
  cash: "cash",
  upi: "UPI",
  card: "card",
  online: "online",
  wallet: "wallet",
};

export function upiPaymentLink(vpa: string, payeeName: string, amount: number, note: string): string {
  const params = new URLSearchParams({ pa: vpa, pn: payeeName, am: amount.toFixed(2), cu: "INR", tn: note });
  return `upi://pay?${params.toString()}`;
}

export async function streamInvoicePdf(
  res: Response,
  data: {
    restaurant: IRestaurant;
    order: IOrder;
    items: IOrderItem[];
    totals: InvoiceTotals;
    preview?: boolean;
    /** A Paytm QR made for this bill (settles it by itself once paid), printed in place of the plain UPI QR. */
    paytmQr?: { link: string; validTill: string } | null;
  }
) {
  const { restaurant, order, items, totals } = data;
  const settings = restaurant.invoiceSettings;
  const paperSize = settings?.paperSize || "a5";
  // Which details show, and how big each part is, for this paper (Settings -> Invoice -> Invoice layout).
  const layout = resolveInvoiceLayout(settings, paperKeyFor(paperSize));
  const show = layout.show;
  const fz = (group: InvoiceFontKey, base: number) =>
    Math.max(6, Math.round(base * SIZE_SCALE[layout.fonts[group]]));

  const logo = show.logo ? await resolveLogoBuffer(restaurant.logoUrl) : null;
  const upiVpa = restaurant.billingSettings?.upiVpa;
  const qrLink =
    data.paytmQr?.link ??
    (upiVpa && order.invoiceNumber
      ? upiPaymentLink(upiVpa, restaurant.billingSettings?.upiPayeeName || restaurant.name, totals.grandTotal, order.invoiceNumber)
      : null);
  const upiQr =
    show.upiQr && order.status === "billed" && qrLink && order.invoiceNumber && totals.grandTotal > 0
      ? await QRCode.toBuffer(qrLink, { margin: 1, width: 240 })
      : null;

  // The same dish at the same price is one line, even when it was ordered in several rounds.
  const billItems = mergeBillLines(billedItems(items));

  const archive = (pdf: Buffer) =>
    putObject("invoices", `${restaurant._id}/${order._id}.pdf`, pdf, "application/pdf").then(() => undefined);

  await renderToPaper(
    res,
    `invoice-${order.invoiceNumber ? order.invoiceNumber.replace(/[^A-Za-z0-9-]/g, "-") : order._id}.pdf`,
    paperSize,
    (doc, x0, usableWidth) => {
      if (logo) drawLogo(doc, logo, x0, usableWidth);

      // The header lines come in the order chosen in Settings > Invoice; the name may run over several lines.
      const tokenText = restaurant.serviceFlow === "cafe" ? orderTokenText(items) : "";
      for (const field of orderFields(settings?.headerOrder, HEADER_FIELDS)) {
        if (field === "name") {
          if (show.restaurantName) doc.fontSize(fz("name", 13.5)).text(invoiceDisplayName(restaurant), { align: "center" });
        } else if (field === "subtext") {
          if (show.restaurantName && invoiceSubtext(restaurant))
            doc.fontSize(fz("subtext", 9)).text(invoiceSubtext(restaurant), { align: "center" });
        } else if (field === "address") {
          if (show.address && restaurant.address)
            doc.fontSize(fz("header", 9)).text(restaurant.address, { align: "center" });
        } else if (field === "gstin") {
          if (show.gstin && restaurant.gstin)
            doc.fontSize(fz("header", 9)).text(`GSTIN: ${restaurant.gstin}`, { align: "center" });
        } else if (field === "fssai") {
          if (show.fssai && restaurant.fssaiLicense)
            doc.fontSize(fz("header", 9)).text(`FSSAI Reg. No: ${restaurant.fssaiLicense}`, { align: "center" });
        } else if (field === "title") {
          doc.moveDown(0.5);
          doc.fontSize(fz("header", 12)).text(invoiceTitle(order), { align: "center" });
        } else if (field === "token") {
          // The cafe token, where the guest looks for it.
          if (show.token && tokenText) {
            doc.moveDown(0.2);
            doc.font("Helvetica-Bold").fontSize(fz("header", 16)).text(tokenText.toUpperCase(), { align: "center" });
            doc.font("Helvetica");
          }
        }
      }
      doc.moveDown(0.5);
      drawSeparator(doc, x0, usableWidth, true);

      doc.fontSize(fz("details", 10));
      const billDate = order.billedAt ?? order.checkinTime;
      for (const field of orderFields(settings?.detailsOrder, DETAIL_FIELDS)) {
        if (field === "invoiceNumber") {
          if (show.invoiceNumber && order.invoiceNumber) doc.text(`Invoice No: ${order.invoiceNumber}`);
        } else if (field === "dateTime") {
          if (show.dateTime) {
            doc.text(
              `Date: ${new Date(billDate).toLocaleString("en-IN", { timeZone: restaurant.timezone || "Asia/Kolkata" })}`
            );
          }
        } else if (field === "orderType") {
          if (show.orderType) doc.text(`Order: ${orderTypeText(order)}`);
        } else if (field === "customer") {
          if (show.customerName) {
            doc.text(
              `Customer: ${order.customerName}` +
                (show.customerPhone && order.customerPhone ? `  (${billPhone(order.customerPhone, settings)})` : "")
            );
          } else if (show.customerPhone && order.customerPhone) {
            doc.text(`Phone: ${billPhone(order.customerPhone, settings)}`);
          }
        } else if (field === "customerGstin") {
          if (show.customerGstin && order.customerGstin) doc.text(`Customer GSTIN: ${order.customerGstin}`);
        }
      }
      const placeOfSupply = order.bill?.placeOfSupply || settings?.placeOfSupply;
      if (show.placeOfSupply && placeOfSupply) doc.text(`Place of supply: ${placeOfSupply}`);
      if (show.sac) doc.text(`SAC: ${order.bill?.sac || settings?.sacCode || DEFAULT_SAC} (restaurant service)`);
      doc.moveDown(0.3);
      drawSeparator(doc, x0, usableWidth);

      const wantUnitPrice = show.unitPrice;
      const showJainTag = show.tags;

      // The dish column is only as wide as the longest dish name needs, so qty sits close to the name instead of
      // far to the right. Qty, price and total never get narrower than their heading and biggest number, so a
      // heading like "Qty" never wraps; the rest of the width goes to the dish column.
      doc.fontSize(fz("items", 10));
      const widest = (samples: string[], bold = false) => {
        doc.font(bold ? "Helvetica-Bold" : "Helvetica");
        const width = Math.max(...samples.map((sample) => doc.widthOfString(sample)));
        doc.font("Helvetica");
        return Math.ceil(width) + 4;
      };
      const longestName = Math.max(
        0,
        ...billItems.map((i) =>
          doc.widthOfString(i.foodName + (showJainTag && i.isJain ? " (Jain)" : "") + freeLabel(i) + refundLabel(i))
        )
      );
      const qtyMin = Math.max(widest(["Qty"], true), widest(["99"]));
      const priceMin = Math.max(widest(["Price"], true), widest(["9999.99"]));
      const totalMin = Math.max(widest(["Total"], true), widest(["99999.99"]));
      // On a narrow roll there is no room for a price column as well, so it is left out rather than
      // pushing the total off the paper.
      const showUnitPrice = wantUnitPrice && usableWidth - (qtyMin + priceMin + totalMin) >= usableWidth * 0.4;
      const numbersMin = qtyMin + totalMin + (showUnitPrice ? priceMin : 0);
      const itemMax = Math.max(usableWidth - numbersMin, usableWidth * 0.25);
      const itemWidth = Math.min(Math.max(longestName + 8, usableWidth * 0.3), itemMax);
      const extra = Math.max(usableWidth - itemWidth - numbersMin, 0);
      const cols = showUnitPrice
        ? [
            { key: "item", width: itemWidth },
            { key: "qty", width: qtyMin + extra * 0.2, align: "right" as const },
            { key: "price", width: priceMin + extra * 0.4, align: "right" as const },
            { key: "total", width: totalMin + extra * 0.4, align: "right" as const },
          ]
        : [
            { key: "item", width: itemWidth },
            { key: "qty", width: qtyMin + extra * 0.3, align: "right" as const },
            { key: "total", width: totalMin + extra * 0.7, align: "right" as const },
          ];

      let y = drawRow(
        doc,
        x0,
        doc.y,
        cols.map((c) => ({
          text: c.key === "item" ? "Item" : c.key === "qty" ? "Qty" : c.key === "price" ? "Price" : "Total",
          width: c.width,
          align: c.align,
        })),
        true
      );
      doc.y = y + 3;
      drawSeparator(doc, x0, usableWidth);

      for (const item of billItems) {
        const name =
          item.foodName + (showJainTag && item.isJain ? " (Jain)" : "") + freeLabel(item) + refundLabel(item);
        const rowCols: Column[] = showUnitPrice
          ? [
              { text: name, width: cols[0].width },
              { text: String(item.quantity), width: cols[1].width, align: "right" },
              { text: baseUnitPrice(item).toFixed(2), width: cols[2].width, align: "right" },
              { text: item.total.toFixed(2), width: cols[3].width, align: "right" },
            ]
          : [
              { text: name, width: cols[0].width },
              { text: String(item.quantity), width: cols[1].width, align: "right" },
              { text: item.total.toFixed(2), width: cols[2].width, align: "right" },
            ];
        y = drawRow(doc, x0, doc.y, rowCols);
        doc.y = y + 3;
        // Customization options that change the price: the base price and each option's extra, per plate.
        doc.fillColor("#475569").fontSize(fz("items", 10) - 1);
        for (const part of priceBreakup(item)) {
          const text = `   ${part.amount === null ? "" : "+ "}${part.label}`;
          y = drawRow(
            doc,
            x0,
            doc.y,
            showUnitPrice
              ? [
                  { text, width: cols[0].width },
                  { text: "", width: cols[1].width, align: "right" },
                  { text: part.amount === null ? "" : part.amount.toFixed(2), width: cols[2].width, align: "right" },
                  { text: "", width: cols[3].width, align: "right" },
                ]
              : [
                  { text: part.amount === null ? text : `${text}  ${part.amount.toFixed(2)}`, width: cols[0].width },
                  { text: "", width: cols[1].width, align: "right" },
                  { text: "", width: cols[2].width, align: "right" },
                ],
          );
          doc.y = y + 1;
        }
        doc.fillColor("#000").fontSize(fz("items", 10));
      }

      doc.moveDown(0.3);
      drawSeparator(doc, x0, usableWidth);

      doc.moveDown(0.3);
      const totalsLabelWidth = usableWidth * 0.6;
      const totalsAmountWidth = usableWidth * 0.4;

      doc.fontSize(fz("totals", 10));
      let ty = drawRow(doc, x0, doc.y, [
        { text: "Subtotal", width: totalsLabelWidth },
        { text: totals.subtotal.toFixed(2), width: totalsAmountWidth, align: "right" },
      ]);
      doc.y = ty + 2;

      const couponDiscount = totals.couponDiscount ?? totals.discount;
      const manualDiscount = totals.manualDiscount ?? 0;
      if (show.discounts && couponDiscount > 0) {
        ty = drawRow(doc, x0, doc.y, [
          { text: order.couponCode ? `Coupon (${order.couponCode})` : "Discount", width: totalsLabelWidth },
          { text: `-${couponDiscount.toFixed(2)}`, width: totalsAmountWidth, align: "right" },
        ]);
        doc.y = ty + 2;
      }
      if (show.discounts && manualDiscount > 0) {
        ty = drawRow(doc, x0, doc.y, [
          { text: "Discount", width: totalsLabelWidth },
          { text: `-${manualDiscount.toFixed(2)}`, width: totalsAmountWidth, align: "right" },
        ]);
        doc.y = ty + 2;
      }
      if (show.discounts && (totals.loyaltyDiscount ?? 0) > 0) {
        ty = drawRow(doc, x0, doc.y, [
          { text: "Loyalty points", width: totalsLabelWidth },
          { text: `-${totals.loyaltyDiscount.toFixed(2)}`, width: totalsAmountWidth, align: "right" },
        ]);
        doc.y = ty + 2;
      }
      if (show.charges && (totals.serviceCharge ?? 0) > 0) {
        ty = drawRow(doc, x0, doc.y, [
          { text: `Service charge (${totals.serviceChargePercent}%)`, width: totalsLabelWidth },
          { text: totals.serviceCharge.toFixed(2), width: totalsAmountWidth, align: "right" },
        ]);
        doc.y = ty + 2;
      }
      if (show.charges && (totals.packagingCharge ?? 0) > 0) {
        ty = drawRow(doc, x0, doc.y, [
          { text: "Packaging", width: totalsLabelWidth },
          { text: totals.packagingCharge.toFixed(2), width: totalsAmountWidth, align: "right" },
        ]);
        doc.y = ty + 2;
      }
      for (const extra of show.charges ? (totals.extraCharges ?? []) : []) {
        ty = drawRow(doc, x0, doc.y, [
          { text: extra.name, width: totalsLabelWidth },
          { text: extra.amount.toFixed(2), width: totalsAmountWidth, align: "right" },
        ]);
        doc.y = ty + 2;
      }

      // A correction made by hand always shows under its own name: the total would not add up without it.
      const adjustmentRow = () => {
        ty = drawRow(doc, x0, doc.y, [
          { text: adjustmentName(totals.adjustmentLabel), width: totalsLabelWidth },
          {
            text: `${totals.adjustment > 0 ? "+" : "-"}${Math.abs(totals.adjustment).toFixed(2)}`,
            width: totalsAmountWidth,
            align: "right",
          },
        ]);
        doc.y = ty + 2;
      };
      if ((totals.adjustment ?? 0) !== 0 && totals.adjustmentBeforeTax) adjustmentRow();

      if (show.taxBreakdown) {
        ty = drawRow(doc, x0, doc.y, [
          { text: "Taxable value", width: totalsLabelWidth },
          { text: totals.taxableAmount.toFixed(2), width: totalsAmountWidth, align: "right" },
        ]);
        doc.y = ty + 2;
      }

      for (const tax of show.taxBreakdown ? totals.taxLines : []) {
        ty = drawRow(doc, x0, doc.y, [
          { text: `${tax.name} (${tax.percent}%)`, width: totalsLabelWidth },
          { text: tax.amount.toFixed(2), width: totalsAmountWidth, align: "right" },
        ]);
        doc.y = ty + 2;
      }

      if (show.roundOff && totals.roundOff !== 0) {
        ty = drawRow(doc, x0, doc.y, [
          { text: "Round off", width: totalsLabelWidth },
          {
            text: `${totals.roundOff > 0 ? "+" : ""}${totals.roundOff.toFixed(2)}`,
            width: totalsAmountWidth,
            align: "right",
          },
        ]);
        doc.y = ty + 2;
      }

      // An adjustment saved before 27 December 2026 was added after tax and round off.
      if ((totals.adjustment ?? 0) !== 0 && !totals.adjustmentBeforeTax) adjustmentRow();

      doc.moveDown(0.2);
      doc.fontSize(fz("grandTotal", 11));
      ty = drawRow(
        doc,
        x0,
        doc.y,
        [
          { text: "Grand Total", width: totalsLabelWidth },
          { text: totals.grandTotal.toFixed(2), width: totalsAmountWidth, align: "right" },
        ],
        true
      );
      doc.y = ty;

      const paidLines = (order.payments ?? []).filter((p) => p.amount > 0);
      if (show.payments && paidLines.length) {
        doc.moveDown(0.3);
        doc.fontSize(fz("totals", 9));
        for (const payment of paidLines) {
          const label =
            `Paid by ${PAYMENT_LABELS[payment.method] ?? payment.method}` +
            (payment.reference ? ` (${payment.reference})` : "");
          ty = drawRow(doc, x0, doc.y, [
            { text: label, width: totalsLabelWidth },
            { text: payment.amount.toFixed(2), width: totalsAmountWidth, align: "right" },
          ]);
          doc.y = ty + 1;
          if (payment.change) {
            ty = drawRow(doc, x0, doc.y, [
              { text: `Cash received ${payment.tendered?.toFixed(2)}, change`, width: totalsLabelWidth },
              { text: payment.change.toFixed(2), width: totalsAmountWidth, align: "right" },
            ]);
            doc.y = ty + 1;
          }
        }
      }

      // Money given back after payment: the invoice above stays as it was billed, this says what came back.
      const refund = refundInfoOf(order);
      if (refund) {
        doc.moveDown(0.3);
        doc.fontSize(fz("totals", 9));
        ty = drawRow(
          doc,
          x0,
          doc.y,
          [
            { text: refund.state === "full" ? "Refunded (all)" : "Refunded", width: totalsLabelWidth },
            { text: `-${refund.refunded.toFixed(2)}`, width: totalsAmountWidth, align: "right" },
          ],
          true
        );
        doc.y = ty + 1;
        ty = drawRow(doc, x0, doc.y, [
          { text: "Net amount received", width: totalsLabelWidth },
          { text: refund.net.toFixed(2), width: totalsAmountWidth, align: "right" },
        ]);
        doc.y = ty + 1;
      }

      if (upiQr) {
        doc.moveDown(0.5);
        const size = Math.min(120, usableWidth * 0.6);
        doc.image(upiQr, x0 + (usableWidth - size) / 2, doc.y, { width: size, height: size });
        doc.y += size + 4;
        doc.fontSize(fz("footer", 8)).text(`Scan to pay Rs. ${totals.grandTotal.toFixed(2)} with any UPI app`, x0, doc.y, {
          width: usableWidth,
          align: "center",
        });
        if (data.paytmQr) {
          doc.fontSize(fz("footer", 8)).text(`QR valid till ${data.paytmQr.validTill}`, x0, doc.y, {
            width: usableWidth,
            align: "center",
          });
        }
      }

      doc.moveDown(0.3);
      drawSeparator(doc, x0, usableWidth, true);

      if (show.terms && settings?.termsText) {
        doc.fontSize(fz("footer", 8)).text(settings.termsText, { align: "left" });
        doc.moveDown(0.3);
      }

      if (show.footer) {
        doc
          .fontSize(fz("footer", 9))
          .text(settings?.footerNote || "Thank you for dining with us!", { align: "center" });
      }
    },
    data.preview ? undefined : archive
  );
}

export async function streamKotPdf(
  res: Response,
  data: {
    restaurant: IRestaurant;
    order: IOrder;
    round: number;
    items: IOrderItem[];
    tableCode?: string;
    tokenNumber?: number | null;
  }
) {
  const { restaurant, order, round, items, tableCode, tokenNumber } = data;
  const settings = restaurant.kotSettings;
  const paperSize = settings?.paperSize || "thermal80";
  // Which details show, and how big each part is, for this paper (Settings -> Kitchen tickets -> Ticket layout).
  const layout = resolveKotLayout(settings, paperKeyFor(paperSize));
  const fz = (group: KotFontKey, base: number) =>
    Math.max(6, Math.round(base * SIZE_SCALE[layout.fonts[group]]));

  const logo = layout.show.logo ? await resolveLogoBuffer(restaurant.logoUrl) : null;

  // Every ticket on a page of its own, all with the same token: one per category with "split by category", and one for
  // each dish of a "one ticket for each dish" category (a single dish asked for on its own is one ticket already).
  const rules = items.length === 1 ? { ...settings, dishTicketCategoryIds: [] } : settings;
  const cut = splitKotTickets(items, rules);
  const numbered = cut.length > 1 && cut.some((t) => t.own);
  const sections: { category?: string; items: IOrderItem[]; ticketOf?: string }[] = cut.map((t, i) => ({
    category: t.label,
    items: t.items,
    ticketOf: numbered ? `Ticket ${i + 1} of ${cut.length}` : undefined,
  }));

  await renderToPaper(res, `kot-${order._id}-round${round}.pdf`, paperSize, (doc, x0, usableWidth) => {
    let tallest = 0;
    sections.forEach((section, index) => {
      if (index > 0) doc.addPage();
      drawKotTicket(doc, x0, usableWidth, section.items, section.category, section.ticketOf);
      tallest = Math.max(tallest, doc.y);
    });
    return tallest;
  });

  function drawKotTicket(
    doc: PDFKit.PDFDocument,
    x0: number,
    usableWidth: number,
    items: IOrderItem[],
    category?: string,
    ticketOf?: string
  ) {
    if (logo) drawLogo(doc, logo, x0, usableWidth);

    if (layout.show.restaurantName) {
      doc.fontSize(fz("name", 14)).text(settings?.displayName?.trim() || restaurant.name, { align: "center" });
      if (settings?.subText?.trim()) doc.fontSize(fz("subtext", 9)).text(settings.subText.trim(), { align: "center" });
    }
    if (layout.show.header) {
      doc
        .fontSize(fz("header", 12))
        .text(`${settings?.headerText || "Kitchen Order Ticket"} - Round ${round}`, { align: "center" });
    }
    if (tokenNumber && layout.show.token) {
      // The number the kitchen calls out - biggest thing on the ticket.
      doc.moveDown(0.2);
      doc.font("Helvetica-Bold").fontSize(fz("token", 20)).text(`TOKEN ${tokenNumber}`, { align: "center" });
      doc.font("Helvetica");
    }
    if (ticketOf) doc.fontSize(fz("orderInfo", 9)).text(ticketOf, { align: "center" });
    if (category && layout.show.station) {
      doc.moveDown(0.2);
      doc.font("Helvetica-Bold").fontSize(fz("header", 13)).text(category.toUpperCase(), { align: "center" });
      doc.font("Helvetica");
    }
    doc.moveDown(0.5);
    drawSeparator(doc, x0, usableWidth, true);

    if (order.orderType !== "dine-in" && layout.show.orderInfo) {
      doc
        .font("Helvetica-Bold")
        .fontSize(fz("orderInfo", 14))
        .text(order.orderType === "takeaway" ? "*** TAKE AWAY - PACK ***" : "*** DELIVERY - PACK ***", {
          align: "center",
        });
      doc.font("Helvetica");
      doc.moveDown(0.2);
    }

    if (layout.show.orderInfo) {
      if (order.orderType === "dine-in") {
        doc
          .font("Helvetica-Bold")
          .fontSize(fz("orderInfo", 16))
          .text(tableCode ? `Table: ${tableCode}` : "Dine-in", { align: "center" });
        doc.font("Helvetica");
        doc.moveDown(0.2);
      } else if (order.orderType === "delivery") {
        doc.fontSize(fz("orderInfo", 10)).text(`Order: Delivery (${order.deliveryProvider})`);
      }
    }
    doc.fontSize(fz("orderInfo", 10));
    if (layout.show.customerName) {
      doc.text(`Customer: ${order.customerName}`);
    }
    if (layout.show.dateTime) doc.text(`Date: ${new Date().toLocaleString()}`);
    doc.moveDown(0.3);
    drawSeparator(doc, x0, usableWidth);

    const showPrices = layout.show.prices;
    const showTags = layout.show.tags;

    const colWidths = showPrices
      ? [usableWidth * 0.1, usableWidth * 0.42, usableWidth * 0.15, usableWidth * 0.15, usableWidth * 0.18]
      : [usableWidth * 0.12, usableWidth * 0.63, usableWidth * 0.25];

    const headerCols: Column[] = showPrices
      ? [
          { text: "Sr.", width: colWidths[0] },
          { text: "Food", width: colWidths[1] },
          { text: "Qty", width: colWidths[2], align: "right" },
          { text: "Price", width: colWidths[3], align: "right" },
          { text: "Total", width: colWidths[4], align: "right" },
        ]
      : [
          { text: "Sr.", width: colWidths[0] },
          { text: "Food", width: colWidths[1] },
          { text: "Qty", width: colWidths[2], align: "right" },
        ];

    doc.fontSize(fz("items", 10));
    let y = drawRow(doc, x0, doc.y, headerCols, true);
    doc.y = y + 3;
    drawSeparator(doc, x0, usableWidth);

    // A paid and a complimentary plate of the same dish are cooked together: one line (unless prices are shown).
    mergeKotLines(items, { keepComplimentary: showPrices }).forEach((item, idx) => {
      const name =
        item.foodName +
        (showTags && item.isJain ? " (Jain)" : "") +
        (showTags && item.isPacked ? " (PACK)" : "") +
        serveWhenTag(item.serveWhen);
      const rowCols: Column[] = showPrices
        ? [
            { text: String(idx + 1), width: colWidths[0] },
            { text: name, width: colWidths[1] },
            { text: String(item.quantity), width: colWidths[2], align: "right" },
            { text: item.unitPrice.toFixed(2), width: colWidths[3], align: "right" },
            { text: item.total.toFixed(2), width: colWidths[4], align: "right" },
          ]
        : [
            { text: String(idx + 1), width: colWidths[0] },
            { text: name, width: colWidths[1] },
            { text: String(item.quantity), width: colWidths[2], align: "right" },
          ];
      y = drawRow(doc, x0, doc.y, rowCols);
      doc.y = y + 3;
      // Customizations & kitchen note printed under the dish so the line cook sees them.
      const extras = [...(item.modifiers?.map((m) => m.label) ?? []), item.note].filter(Boolean).join(", ");
      if (extras && layout.show.notes) {
        doc
          .font("Helvetica-Bold")
          .fontSize(fz("notes", 9))
          .text(`  + ${extras}`, x0 + colWidths[0], doc.y, { width: usableWidth - colWidths[0] });
        doc.font("Helvetica").fontSize(fz("items", 10));
        doc.y += 2;
      }
      for (const part of layout.show.comboParts ? (item.components ?? []) : []) {
        doc
          .fontSize(fz("notes", 9))
          .text(`  - ${part.quantity * item.quantity} x ${part.name}`, x0 + colWidths[0], doc.y, {
            width: usableWidth - colWidths[0],
          });
        doc.fontSize(fz("items", 10));
        doc.y += 1;
      }
    });

    doc.moveDown(0.3);
    drawSeparator(doc, x0, usableWidth, true);

    if (layout.show.itemCount) {
      const count = items.reduce((sum, i) => sum + i.quantity, 0);
      doc.fontSize(fz("items", 9)).text(`${count} item${count === 1 ? "" : "s"}`, { align: "left" });
    }
    if (settings?.footerNote && layout.show.footer) {
      doc.fontSize(fz("footer", 9)).text(settings.footerNote, { align: "center" });
    }
  }
}

export async function streamOrdersReportPdf(
  res: Response,
  data: {
    restaurant: IRestaurant;
    filename: string;
    title: string;
    rangeLabel: string;
    rows: OrdersReportRow[];
    total: number;
    count: number;
  }
): Promise<void> {
  const { restaurant, filename, title, rangeLabel, rows, total, count } = data;
  const margin = 36;

  const pdf = await new Promise<Buffer>((resolve, reject) => {
    const doc = new PDFDocument({ size: "A4", margin });
    const chunks: Buffer[] = [];
    doc.on("data", (c: Buffer) => chunks.push(c));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);

    const left = margin;
    const right = doc.page.width - margin;
    const width = right - left;
    // Column x-offsets and widths: customer, type, check-in, status, payment, total.
    const cols = [
      { key: "customer", label: "Customer", w: 0.24, align: "left" as const },
      { key: "type", label: "Type", w: 0.2, align: "left" as const },
      { key: "checkin", label: "Check-in", w: 0.22, align: "left" as const },
      { key: "status", label: "Status", w: 0.12, align: "left" as const },
      { key: "payment", label: "Payment", w: 0.1, align: "left" as const },
      { key: "total", label: "Total", w: 0.12, align: "right" as const },
    ];
    const xs: number[] = [];
    let acc = left;
    for (const c of cols) {
      xs.push(acc);
      acc += c.w * width;
    }

    doc.font("Helvetica-Bold").fontSize(16).fillColor("#111").text(restaurant.name, left, doc.y);
    doc.font("Helvetica").fontSize(11).fillColor("#333").text(title);
    doc.fontSize(9).fillColor("#666").text(`${rangeLabel}  |  Generated ${new Date().toLocaleString()}`);
    doc.moveDown(0.6);

    const drawHeader = () => {
      const y = doc.y;
      doc.font("Helvetica-Bold").fontSize(9).fillColor("#111");
      cols.forEach((c, i) => doc.text(c.label, xs[i], y, { width: c.w * width - 4, align: c.align }));
      doc.moveDown(0.3);
      doc.moveTo(left, doc.y).lineTo(right, doc.y).lineWidth(0.5).strokeColor("#bbb").stroke();
      doc.moveDown(0.2);
    };
    drawHeader();

    doc.font("Helvetica").fontSize(9).fillColor("#222");
    for (const row of rows) {
      // Start a new page (and repeat the header) before a row would overflow the bottom margin.
      if (doc.y > doc.page.height - margin - 40) {
        doc.addPage();
        drawHeader();
        doc.font("Helvetica").fontSize(9).fillColor("#222");
      }
      const y = doc.y;
      const cells = [row.customer, row.type, row.checkin, row.status, row.payment, row.total.toFixed(2)];
      let maxH = 0;
      cells.forEach((val, i) => {
        const w = cols[i].w * width - 4;
        const h = doc.heightOfString(String(val), { width: w });
        if (h > maxH) maxH = h;
      });
      cells.forEach((val, i) =>
        doc.text(String(val), xs[i], y, { width: cols[i].w * width - 4, align: cols[i].align })
      );
      doc.y = y + maxH + 3;
    }

    doc.moveDown(0.3);
    doc.moveTo(left, doc.y).lineTo(right, doc.y).lineWidth(0.5).strokeColor("#bbb").stroke();
    doc.moveDown(0.3);
    doc.font("Helvetica-Bold").fontSize(10).fillColor("#111");
    const ty = doc.y;
    doc.text(`Total orders: ${count}`, left, ty, { width: width * 0.6, align: "left" });
    doc.text(`Grand total: ${total.toFixed(2)}`, left, ty, { width, align: "right" });

    doc.end();
  });

  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `inline; filename="${filename}"`);
  res.end(pdf);
}
