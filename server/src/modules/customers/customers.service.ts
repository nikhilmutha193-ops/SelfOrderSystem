import { baseUnitPrice, mergeBillLines, priceBreakup, billedItems } from "../../utils/billLines";
import { refundInfoOf } from "../../utils/refundInfo";
import { freeQtyOf } from "../../utils/complimentaryLimits";
import jwt from "jsonwebtoken";
import { FilterQuery, Types } from "mongoose";

import { RequestContext } from "../../core/context";
import { withTransaction } from "../../core/transaction";
import { ICustomer } from "../../models/Customer";
import { ILoyaltyEntry } from "../../models/LoyaltyEntry";
import { IBirthdaySmsSettings, ILoyaltySettings } from "../../models/Restaurant";
import { writeAudit } from "../../utils/audit";
import { HttpError } from "../../utils/httpError";
import { computeInvoiceTotals, round2 } from "../../utils/invoice";
import { DEFAULT_SAC } from "../../utils/invoiceNumber";
import { DETAIL_FIELDS, HEADER_FIELDS, invoiceDisplayName, invoiceSubtext, orderFields } from "../../utils/invoiceFields";
import { orderTokenText } from "../../utils/orderToken";
import { invoiceTitle, orderTypeText, PAYMENT_LABELS } from "../../utils/pdf";
import { sendBirthdayGreetingsForRestaurant } from "../../utils/birthdaySmsScheduler";
import { billPhone, customerPhone, normalizePhone } from "../../utils/phone";
import { sendSms } from "../../utils/sms";
import { pricingFor, totalsForOrder } from "../orders/orders.billing";
import { creditBalance } from "../credit/credit.service";
import { CustomersRepository } from "./customers.repository";
import {
  BirthdaySmsSettingsInput,
  LoyaltySettingsInput,
  SendCampaignInput,
  SmsTemplateInput,
  UpdateCustomerInput,
} from "./customers.schema";
import { loyaltyBalance } from "./loyalty";

const CAMPAIGN_CONCURRENCY = 10;

// Names the system or a skipped form puts on an order when nobody gave one: not a customer's name.
const GENERIC_NAMES = new Set(["", "walk-in", "walk in", "walkin", "guest", "counter", "customer", "takeaway", "dine-in", "dine in"]);
// "Guest K7M2" (the short name a guest who skipped their details gets) and "Kiosk #12" (a kiosk order).
const PLACEHOLDER_NAME = /^(guest [A-Z0-9]{4}|kiosk #?\d+)$/i;
const DEFAULT_LOYALTY: ILoyaltySettings = {
  enabled: false,
  pointsPer100: 5,
  pointValue: 1,
  minRedeem: 50,
  expiryDays: 365,
};
const DEFAULT_BIRTHDAY_SMS: IBirthdaySmsSettings = {
  enabled: false,
  template: "Happy Birthday {name}! From all of us at {restaurant}, have a wonderful day. See you soon!",
};
const BILL_LINK_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

function cleanName(name: string | undefined) {
  const trimmed = (name ?? "").trim();
  return GENERIC_NAMES.has(trimmed.toLowerCase()) || PLACEHOLDER_NAME.test(trimmed) ? "" : trimmed;
}

async function loyaltySettings(repo: CustomersRepository): Promise<ILoyaltySettings> {
  const restaurant = await repo.findRestaurant("loyaltySettings");
  const saved = restaurant?.loyaltySettings;
  return saved ? { ...DEFAULT_LOYALTY, ...JSON.parse(JSON.stringify(saved)) } : DEFAULT_LOYALTY;
}

function summary(
  customer: ICustomer,
  entries: Pick<ILoyaltyEntry, "type" | "points" | "expiresAt" | "createdAt">[],
  settings: ILoyaltySettings
) {
  const { balance, expiringSoon } = loyaltyBalance(entries);
  return {
    _id: customer._id,
    phone: customer.phone,
    name: customer.name,
    birthday: customer.birthday ?? "",
    anniversary: customer.anniversary ?? "",
    visitCount: customer.visitCount,
    totalSpend: customer.totalSpend,
    firstVisitAt: customer.firstVisitAt ?? null,
    lastVisitAt: customer.lastVisitAt ?? null,
    tags: customer.tags ?? [],
    marketingConsent: customer.marketingConsent,
    points: balance,
    pointsValue: round2(balance * settings.pointValue),
    expiringSoon,
  };
}

/**
 * Makes the order's guest a customer, but only for real details: a usable phone number and a real name. A guest who
 * skipped their details ("Guest", "Guest K7M2", "Walk-in", a kiosk number) or typed a made-up number is not added;
 * the order keeps what was typed and is linked later if the details are completed.
 */
export async function linkOrder(restaurantId: string, orderId: string, birthday?: string) {
  const repo = new CustomersRepository(restaurantId);
  const order = await repo.findOrder(orderId);
  if (!order || order.customerId) return;
  const phone = customerPhone(order.customerPhone);
  if (!phone) return;
  const name = cleanName(order.customerName);
  // Someone we already know by this number is linked even when this order carries no name.
  if (!name && !(await repo.findByPhone(phone))) return;
  const customer = await repo.upsertByPhone(phone, name);
  let dirty = false;
  if (!customer.name && name) {
    customer.name = name;
    dirty = true;
  }
  // Only fills in a birthday the customer doesn't already have - never overwrites one staff
  // already set from the admin side.
  if (!customer.birthday && birthday) {
    customer.birthday = birthday;
    dirty = true;
  }
  // Consent only ever turns on here, never off - a later order with the box unchecked isn't a
  // guest withdrawing consent, just a form they didn't see again.
  if (order.customerMarketingConsent && !customer.marketingConsent) {
    customer.marketingConsent = true;
    dirty = true;
  }
  if (dirty) await customer.save();
  await repo.setOrderCustomer(order._id, customer._id);
}

/**
 * A guest filled in or completed their details after the order was already created - link it if
 * it wasn't already (now that there may be a usable phone), or, if it was already linked, just
 * fill in the birthday and/or marketing consent on the existing customer if still missing.
 */
export async function applyCustomerUpdate(restaurantId: string, orderId: string, birthday?: string) {
  const repo = new CustomersRepository(restaurantId);
  const order = await repo.findOrder(orderId);
  if (!order) return;
  if (!order.customerId) {
    await linkOrder(restaurantId, orderId, birthday);
    return;
  }
  const customer = await repo.findById(order.customerId);
  if (!customer) return;
  let dirty = false;
  if (birthday && !customer.birthday) {
    customer.birthday = birthday;
    dirty = true;
  }
  if (order.customerMarketingConsent && !customer.marketingConsent) {
    customer.marketingConsent = true;
    dirty = true;
  }
  if (dirty) await customer.save();
}

export async function onSettled(restaurantId: string, orderId: string) {
  await linkOrder(restaurantId, orderId);
  const repo = new CustomersRepository(restaurantId);
  const order = await repo.findOrder(orderId);
  if (!order?.customerId) return;
  const existing = await repo.entriesForOrder(order._id);
  if (existing.some((e) => e.type === "earn")) return;

  const total = order.bill?.grandTotal ?? 0;
  await repo.recordVisit(order.customerId, total, order.checkoutTime ?? new Date());
  const settings = await loyaltySettings(repo);
  if (!settings.enabled || settings.pointsPer100 <= 0) return;
  const points = Math.floor((total * settings.pointsPer100) / 100);
  if (points <= 0) return;
  await repo.addEntry({
    customerId: order.customerId,
    type: "earn",
    points,
    orderId: order._id,
    expiresAt: settings.expiryDays > 0 ? new Date(Date.now() + settings.expiryDays * DAY_MS) : null,
    note: `Bill ${order.invoiceNumber ?? ""}`.trim(),
  });
}

export async function onCancelled(restaurantId: string, orderId: string, voided: boolean) {
  const repo = new CustomersRepository(restaurantId);
  const order = await repo.findOrder(orderId);
  if (!order?.customerId) return;
  const entries = await repo.entriesForOrder(order._id);
  const redeemed = entries
    .filter((e) => e.type === "redeem" || (e.type === "reverse" && e.points > 0))
    .reduce((s, e) => s + e.points, 0);
  if (redeemed < 0) {
    await repo.addEntry({
      customerId: order.customerId,
      type: "reverse",
      points: -redeemed,
      orderId: order._id,
      note: "Points returned: order cancelled",
    });
  }
  if (!voided) return;
  const earned = entries
    .filter((e) => e.type === "earn" || (e.type === "reverse" && e.points < 0))
    .reduce((s, e) => s + e.points, 0);
  if (earned > 0) {
    await repo.addEntry({
      customerId: order.customerId,
      type: "reverse",
      points: -earned,
      orderId: order._id,
      note: "Points taken back: bill voided",
    });
  }
  if (entries.some((e) => e.type === "earn") || order.bill)
    await repo.undoVisit(order.customerId, order.bill?.grandTotal ?? 0);
}

async function openOrderWithCustomer(ctx: RequestContext, repo: CustomersRepository, orderId: string) {
  let order = await repo.findOrder(orderId);
  if (!order) throw new HttpError(404, "Order not found");
  if (order.status !== "open")
    throw new HttpError(409, "Points can only be used on an open order. Reopen the bill first.");
  if (!order.customerId) {
    await linkOrder(ctx.restaurantId, orderId);
    order = await repo.findOrder(orderId);
  }
  if (!order?.customerId) throw new HttpError(409, "Add the guest's phone number to use points");
  return order;
}

export async function redeemPoints(ctx: RequestContext, orderId: string, points: number) {
  const repo = new CustomersRepository(ctx.restaurantId);
  const settings = await loyaltySettings(repo);
  if (!settings.enabled) throw new HttpError(409, "Loyalty points are turned off");
  const order = await openOrderWithCustomer(ctx, repo, orderId);
  if (points < settings.minRedeem) throw new HttpError(400, `Redeem at least ${settings.minRedeem} points`);

  const restaurant = await repo.findRestaurant("billingSettings taxRates");
  const items = await repo.findItems(order._id);
  const totals = computeInvoiceTotals(items, [], { ...pricingFor(order, restaurant, items), loyaltyDiscount: 0 });
  const payable = round2(totals.subtotal - totals.discount);
  const amount = round2(points * settings.pointValue);
  if (amount > payable) {
    const most = settings.pointValue > 0 ? Math.floor(payable / settings.pointValue) : 0;
    throw new HttpError(400, `That's more than the bill. Use up to ${most} points.`);
  }

  const customerId = order.customerId!;
  const previous = order.loyaltyRedeem;
  await withTransaction(async (session) => {
    await repo.touch(customerId, session);
    const available = loyaltyBalance(await repo.entries(customerId, session)).balance + (previous?.points ?? 0);
    if (points > available) throw new HttpError(409, `Only ${available} points are available`);
    if (previous) {
      await repo.addEntry(
        {
          customerId,
          type: "reverse",
          points: previous.points,
          orderId: order._id,
          note: "Points returned: redemption changed",
        },
        session
      );
    }
    await repo.addEntry(
      {
        customerId,
        type: "redeem",
        points: -points,
        orderId: order._id,
        note: `Used on order for ${order.customerName}`,
      },
      session
    );
    await repo.setLoyaltyRedeem(order._id, { points, amount }, session);
  });
  await writeAudit(
    ctx,
    "loyalty.redeem",
    `Redeemed ${points} points (₹${amount.toFixed(2)}) for ${order.customerName}`
  );
  return orderCustomer(ctx, orderId);
}

export async function removeRedemption(ctx: RequestContext, orderId: string) {
  const repo = new CustomersRepository(ctx.restaurantId);
  const order = await openOrderWithCustomer(ctx, repo, orderId);
  const previous = order.loyaltyRedeem;
  if (!previous) throw new HttpError(409, "No points are used on this order");
  await withTransaction(async (session) => {
    await repo.touch(order.customerId!, session);
    await repo.addEntry(
      {
        customerId: order.customerId!,
        type: "reverse",
        points: previous.points,
        orderId: order._id,
        note: "Points returned: removed from order",
      },
      session
    );
    await repo.setLoyaltyRedeem(order._id, null, session);
  });
  return orderCustomer(ctx, orderId);
}

/**
 * A guest checking their own phone number on the table sign-in/menu page, not a staff lookup -
 * returns only what's needed to pre-fill a form (name, birthday), never spend/points/visit
 * history, so one guest can't fish for another's loyalty details by guessing phone numbers.
 */
export async function guestLookup(restaurantId: string, rawPhone: string) {
  const phone = normalizePhone(rawPhone);
  if (!phone) return null;
  const customer = await new CustomersRepository(restaurantId).findByPhone(phone);
  if (!customer) return null;
  return { name: customer.name || "", birthday: customer.birthday || "" };
}

export async function lookup(ctx: RequestContext, rawPhone: string) {
  const phone = normalizePhone(rawPhone);
  if (!phone) throw new HttpError(400, "Enter a valid phone number");
  const repo = new CustomersRepository(ctx.restaurantId);
  const [customer, settings] = await Promise.all([repo.findByPhone(phone), loyaltySettings(repo)]);
  if (!customer) return { phone, customer: null };
  return { phone, customer: summary(customer, await repo.entries(customer._id), settings) };
}

export async function orderCustomer(ctx: RequestContext, orderId: string) {
  const repo = new CustomersRepository(ctx.restaurantId);
  const order = await repo.findOrder(orderId);
  if (!order) throw new HttpError(404, "Order not found");
  const settings = await loyaltySettings(repo);
  const loyalty = { enabled: settings.enabled, pointValue: settings.pointValue, minRedeem: settings.minRedeem };
  const customer = order.customerId ? await repo.findById(order.customerId) : null;
  return {
    customer: customer ? summary(customer, await repo.entries(customer._id), settings) : null,
    redeem: order.loyaltyRedeem ?? null,
    loyalty,
    credit: customer
      ? { balance: await creditBalance(ctx.restaurantId, customer._id), creditLimit: customer.creditLimit ?? null }
      : null,
  };
}

export async function attachToOrder(ctx: RequestContext, orderId: string, rawPhone: string, name: string) {
  const phone = customerPhone(rawPhone);
  if (!phone) throw new HttpError(400, "Enter a valid phone number");
  const repo = new CustomersRepository(ctx.restaurantId);
  const order = await repo.findOrder(orderId);
  if (!order) throw new HttpError(404, "Order not found");
  if (order.status !== "open" && order.status !== "billed") throw new HttpError(409, "This order is closed");
  if (order.loyaltyRedeem && order.customerId) {
    throw new HttpError(409, "Remove the points used on this order before changing the guest");
  }
  // A new customer needs a real name too; someone already known by this number does not.
  const newName = cleanName(name) || cleanName(order.customerName);
  if (!newName && !(await repo.findByPhone(phone))) {
    throw new HttpError(400, "Enter the customer's name to add a new customer");
  }
  const customer = await repo.upsertByPhone(phone, newName);
  if (!customer.name && cleanName(name)) {
    customer.name = cleanName(name);
    await customer.save();
  }
  await repo.setOrderCustomer(order._id, customer._id, {
    customerPhone: rawPhone.trim(),
    ...(cleanName(order.customerName) === "" && customer.name && { customerName: customer.name }),
  });
  return orderCustomer(ctx, orderId);
}

function upcomingMonthDays(days: number) {
  const out: string[] = [];
  for (let i = 0; i < days; i++) {
    const d = new Date(Date.now() + i * DAY_MS);
    out.push(`${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`);
  }
  return out;
}

export async function listCustomers(ctx: RequestContext, segment?: string, q?: string) {
  const repo = new CustomersRepository(ctx.restaurantId);
  const filter: FilterQuery<ICustomer> = {};
  if (segment === "regulars") filter.visitCount = { $gte: 3 };
  if (segment === "lapsed") filter.lastVisitAt = { $lt: new Date(Date.now() - 30 * DAY_MS) };
  if (segment === "birthdays") filter.birthday = { $in: upcomingMonthDays(7) };
  if (segment === "consented") filter.marketingConsent = true;
  if (q) {
    const digits = q.replace(/\D/g, "");
    const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    filter.$or = [
      { name: { $regex: escaped, $options: "i" } },
      ...(digits.length >= 3 ? [{ phone: { $regex: digits } }] : []),
    ];
  }
  const [customers, settings] = await Promise.all([repo.list(filter, 200), loyaltySettings(repo)]);
  return Promise.all(customers.map(async (c) => summary(c, await repo.entries(c._id), settings)));
}

export async function customerProfile(ctx: RequestContext, id: string) {
  const repo = new CustomersRepository(ctx.restaurantId);
  const customer = await repo.findById(id);
  if (!customer) throw new HttpError(404, "Customer not found");
  const [entries, orders, settings] = await Promise.all([
    repo.entries(customer._id),
    repo.customerOrders(customer._id, 50),
    loyaltySettings(repo),
  ]);
  return {
    customer: summary(customer, entries, settings),
    orders: orders.map((o) => ({
      _id: o._id,
      orderType: o.orderType,
      status: o.status,
      invoiceNumber: o.invoiceNumber ?? null,
      date: o.checkoutTime ?? o.createdAt,
      total: o.bill?.grandTotal ?? null,
      pointsUsed: o.loyaltyRedeem?.points ?? 0,
    })),
    ledger: [...entries].reverse().slice(0, 50),
  };
}

export async function updateCustomer(ctx: RequestContext, id: string, input: UpdateCustomerInput) {
  const repo = new CustomersRepository(ctx.restaurantId);
  const customer = await repo.findById(id);
  if (!customer) throw new HttpError(404, "Customer not found");
  if (input.marketingConsent && !customer.marketingConsent) customer.consentAt = new Date();
  if (!input.marketingConsent) customer.consentAt = null;
  customer.set({
    name: input.name,
    birthday: input.birthday || undefined,
    anniversary: input.anniversary || undefined,
    tags: [...new Set(input.tags)],
    marketingConsent: input.marketingConsent,
  });
  await customer.save();
  return customerProfile(ctx, id);
}

export async function getLoyaltySettings(ctx: RequestContext) {
  return loyaltySettings(new CustomersRepository(ctx.restaurantId));
}

export async function saveLoyaltySettings(ctx: RequestContext, input: LoyaltySettingsInput) {
  await new CustomersRepository(ctx.restaurantId).updateLoyaltySettings(input);
  await writeAudit(
    ctx,
    "loyalty.settings",
    input.enabled
      ? `Loyalty on: ${input.pointsPer100} points per ₹100, ₹${input.pointValue} per point, min ${input.minRedeem}, expiry ${input.expiryDays} days`
      : "Loyalty turned off"
  );
  return input;
}

export async function getBirthdaySmsSettings(ctx: RequestContext) {
  const repo = new CustomersRepository(ctx.restaurantId);
  const restaurant = await repo.findRestaurant("birthdaySmsSettings");
  const saved = restaurant?.birthdaySmsSettings;
  return saved ? { ...DEFAULT_BIRTHDAY_SMS, ...JSON.parse(JSON.stringify(saved)) } : DEFAULT_BIRTHDAY_SMS;
}

export async function saveBirthdaySmsSettings(ctx: RequestContext, input: BirthdaySmsSettingsInput) {
  await new CustomersRepository(ctx.restaurantId).updateBirthdaySmsSettings(input);
  await writeAudit(ctx, "customers.birthdaySms", input.enabled ? "Birthday SMS turned on" : "Birthday SMS turned off");
  return input;
}

// Lets staff send today's birthday texts on demand instead of waiting for the hourly scheduler -
// e.g. to test the template, or if the automatic toggle is off. Still only texts each guest once
// per year (sendBirthdayGreetingsForRestaurant checks birthdayGreetedYear), so it's safe to click
// more than once.
export async function sendBirthdayGreetingsNow(ctx: RequestContext) {
  const repo = new CustomersRepository(ctx.restaurantId);
  const restaurant = await repo.findRestaurant("name timezone birthdaySmsSettings");
  if (!restaurant) throw new HttpError(404, "Restaurant not found");
  const template = restaurant.birthdaySmsSettings?.template;
  if (!template) throw new HttpError(400, "Save a message template first");

  const sentCount = await sendBirthdayGreetingsForRestaurant(restaurant);
  await writeAudit(
    ctx,
    "customers.birthdaySms.sendNow",
    `Manually sent birthday SMS to ${sentCount} guest${sentCount === 1 ? "" : "s"}`
  );
  return { sentCount };
}

export async function listSmsTemplates(ctx: RequestContext) {
  return new CustomersRepository(ctx.restaurantId).listSmsTemplates();
}

export async function createSmsTemplate(ctx: RequestContext, input: SmsTemplateInput) {
  const template = await new CustomersRepository(ctx.restaurantId).createSmsTemplate(input);
  await writeAudit(ctx, "customers.smsTemplate.create", `Saved SMS template "${input.name}"`);
  return template;
}

export async function updateSmsTemplate(ctx: RequestContext, id: string, input: SmsTemplateInput) {
  const template = await new CustomersRepository(ctx.restaurantId).updateSmsTemplate(id, input);
  if (!template) throw new HttpError(404, "Template not found");
  await writeAudit(ctx, "customers.smsTemplate.update", `Updated SMS template "${input.name}"`);
  return template;
}

export async function deleteSmsTemplate(ctx: RequestContext, id: string) {
  const template = await new CustomersRepository(ctx.restaurantId).deleteSmsTemplate(id);
  if (!template) throw new HttpError(404, "Template not found");
  await writeAudit(ctx, "customers.smsTemplate.delete", `Deleted SMS template "${template.name}"`);
}

// Sends in small concurrent batches rather than all at once (to stay polite to the SMS provider)
// or one at a time (which could take minutes for a large list).
async function sendInBatches(recipients: { phone: string }[], message: string, restaurantId: string): Promise<number> {
  let sent = 0;
  for (let i = 0; i < recipients.length; i += CAMPAIGN_CONCURRENCY) {
    const batch = recipients.slice(i, i + CAMPAIGN_CONCURRENCY);
    const results = await Promise.all(batch.map((r) => sendSms(r.phone, message, restaurantId)));
    sent += results.filter(Boolean).length;
  }
  return sent;
}

export async function sendSmsCampaign(ctx: RequestContext, input: SendCampaignInput) {
  const repo = new CustomersRepository(ctx.restaurantId);
  const recipients = await repo.listConsented();
  if (recipients.length === 0) throw new HttpError(400, "No customers have agreed to receive offers yet");

  const sentCount = await sendInBatches(recipients, input.message, ctx.restaurantId);
  const record = await repo.createSmsCampaign({
    message: input.message,
    recipientCount: recipients.length,
    sentCount,
    sentBy: ctx.admin?.username ?? "",
  });
  await writeAudit(
    ctx,
    "customers.smsCampaign.send",
    `Sent "${input.message.slice(0, 40)}" to ${sentCount}/${recipients.length} guests who agreed to offers`
  );
  return record;
}

export async function listSmsCampaigns(ctx: RequestContext) {
  return new CustomersRepository(ctx.restaurantId).listSmsCampaigns(50);
}

function billSecret() {
  const secret = process.env.JWT_SECRET;
  if (!secret) throw new Error("JWT_SECRET is not set");
  return `${secret}:bill-link`;
}

export async function shareBill(
  ctx: RequestContext,
  orderId: string,
  origin: string | undefined,
  phoneOverride?: string
) {
  const repo = new CustomersRepository(ctx.restaurantId);
  const order = await repo.findOrder(orderId);
  if (!order) throw new HttpError(404, "Order not found");
  if (!order.invoiceNumber || (order.status !== "billed" && order.status !== "closed")) {
    throw new HttpError(409, "Generate the bill first");
  }
  const restaurant = await repo.findRestaurant("name publicUrl");
  const base = (restaurant?.publicUrl || origin || "").replace(/\/+$/, "");
  const token = jwt.sign({ oid: order._id.toString(), rid: ctx.restaurantId }, billSecret(), {
    audience: "bill",
    expiresIn: `${BILL_LINK_DAYS}d`,
  });
  const url = `${base}/bill/${token}`;
  const phone = normalizePhone(phoneOverride ?? order.customerPhone);
  if (phoneOverride && !phone) throw new HttpError(400, "Enter a valid 10-digit mobile number");
  const total = order.bill?.grandTotal ?? 0;
  const text = `${restaurant?.name ?? "Your restaurant"}: bill ${order.invoiceNumber} for ₹${total.toFixed(2)}. View or download it here: ${url}`;
  return {
    url,
    expiresAt: new Date(Date.now() + BILL_LINK_DAYS * DAY_MS),
    whatsappUrl: `https://wa.me/${phone ?? ""}?text=${encodeURIComponent(text)}`,
    hasPhone: !!phone,
  };
}

async function billFromToken(restaurantId: string, token: string) {
  let payload: { oid?: string; rid?: string };
  try {
    payload = jwt.verify(token, billSecret(), { audience: "bill" }) as { oid?: string; rid?: string };
  } catch (err) {
    if (err instanceof jwt.TokenExpiredError)
      throw new HttpError(410, "This bill link has expired. Ask the restaurant for a new one.");
    throw new HttpError(404, "Bill not found");
  }
  if (payload.rid !== restaurantId || !payload.oid || !Types.ObjectId.isValid(payload.oid))
    throw new HttpError(404, "Bill not found");
  const repo = new CustomersRepository(restaurantId);
  const order = await repo.findOrder(payload.oid);
  if (!order?.invoiceNumber) throw new HttpError(404, "Bill not found");
  const [items, restaurant] = await Promise.all([repo.findItems(order._id), repo.findRestaurant("")]);
  if (!restaurant) throw new HttpError(404, "Bill not found");
  return { order, items, restaurant, totals: totalsForOrder(order, items, restaurant) };
}

export async function publicBill(restaurantId: string, token: string) {
  const { order, items, restaurant, totals } = await billFromToken(restaurantId, token);
  // Shows what the PDF invoice shows, following the same invoice settings.
  const settings = restaurant.invoiceSettings;
  return {
    restaurant: {
      name: invoiceDisplayName(restaurant),
      subText: invoiceSubtext(restaurant),
      address: restaurant.address ?? "",
      gstin: restaurant.gstin ?? "",
      fssaiLicense: restaurant.fssaiLicense ?? "",
      logoUrl: settings?.showLogo === false ? "" : (restaurant.logoUrl ?? ""),
      timezone: restaurant.timezone || "Asia/Kolkata",
    },
    order: {
      invoiceNumber: order.invoiceNumber,
      title: invoiceTitle(order),
      billedAt: order.billedAt ?? order.checkinTime ?? order.createdAt,
      customerName: order.customerName,
      customerPhone: settings?.showCustomerPhone !== false ? billPhone(order.customerPhone, settings) : "",
      customerGstin: order.customerGstin ?? "",
      token: restaurant.serviceFlow === "cafe" ? orderTokenText(items) : "",
      orderType: order.orderType,
      orderTypeText: orderTypeText(order),
      placeOfSupply: order.bill?.placeOfSupply || settings?.placeOfSupply || "",
      sac: order.bill?.sac || settings?.sacCode || DEFAULT_SAC,
      status: order.status,
      voided: !!order.voidedAt,
      // Money given back since the bill was paid: the invoice keeps its totals and says what was refunded.
      refund: refundInfoOf(order),
      paymentMethod: order.paymentMethod,
      couponCode: order.couponCode ?? null,
      payments: (order.payments ?? []).map((p) => ({
        label: `Paid by ${PAYMENT_LABELS[p.method] ?? p.method}${p.reference ? ` (${p.reference})` : ""}`,
        amount: p.amount,
        tendered: p.tendered ?? null,
        change: p.change ?? 0,
      })),
    },
    display: {
      headerOrder: orderFields(settings?.headerOrder, HEADER_FIELDS),
      detailsOrder: orderFields(settings?.detailsOrder, DETAIL_FIELDS),
      showUnitPrice: settings?.showUnitPrice !== false,
      showJainTag: settings?.showJainTag !== false,
      termsText: settings?.termsText ?? "",
      footerNote: settings?.footerNote || "Thank you for dining with us!",
    },
    items: mergeBillLines(billedItems(items))
      .map((i) => ({
        foodName: i.foodName,
        quantity: i.quantity,
        unitPrice: baseUnitPrice(i),
        total: i.total,
        complimentary: !!i.complimentary,
        freeQty: freeQtyOf(i),
        refundedQty: i.refundedQty ?? 0,
        isJain: !!i.isJain,
        breakup: priceBreakup(i),
      })),
    totals,
  };
}

export async function publicBillPdfData(restaurantId: string, token: string) {
  return billFromToken(restaurantId, token);
}
