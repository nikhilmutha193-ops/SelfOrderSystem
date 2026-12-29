import { Request, Response } from "express";

import { asyncHandler } from "../middleware/errorHandler";
import LandingContent from "../models/LandingContent";
import Restaurant from "../models/Restaurant";
import { embedFromCode, mapFor } from "../utils/mapEmbed";
import { HttpError } from "../utils/httpError";

export async function getOrCreateLandingContent(restaurantId: string) {
  const existing = await LandingContent.findOne({ restaurantId });
  if (existing) return existing;
  return LandingContent.create({ restaurantId });
}

export const getLandingContent = asyncHandler(async (req: Request, res: Response) => {
  res.json(await getOrCreateLandingContent(req.restaurantId!));
});

const SECTIONS = [
  "hero",
  "bookButton",
  "serve",
  "menu",
  "todaySpecial",
  "reviews",
  "menuCard",
  "seo",
  "embed",
  "nav",
  "story",
  "outlets",
  "reels",
  "scenes",
  "buttons",
  "partnership",
  "footer",
] as const;

/** The landing page buttons with a switch in Admin → Landing page → Buttons. */
const BUTTON_KEYS = [
  "navOrder",
  "tiffinButton",
  "reelsFollow",
  "postsFollow",
  "reelPlay",
  "reviewArrows",
  "bandButton",
  "directions",
  "outletMenu",
  "orderCardButton",
] as const;

export const updateLandingContent = asyncHandler(async (req: Request, res: Response) => {
  const doc = await getOrCreateLandingContent(req.restaurantId!);
  const body = (req.body ?? {}) as Record<string, unknown>;

  for (const key of SECTIONS) {
    if (body[key] !== undefined) {
      doc.set(key, body[key]);
    }
  }
  if (body.hero !== undefined) {
    // Where a hero button goes: a place on this page, a page of this site, or another site; nothing that runs script.
    for (const key of ["primaryUrl", "secondaryUrl"] as const) {
      const value = typeof doc.hero[key] === "string" ? doc.hero[key].trim() : "";
      if (value && !/^(#[A-Za-z0-9_-]+|\/[^\s]*|https?:\/\/[^\s]+)$/.test(value)) {
        throw new HttpError(400, "A button link must start with #, / or https://");
      }
      doc.hero[key] = value;
    }
  }
  if (body.bookButton !== undefined) {
    const label = typeof doc.bookButton?.label === "string" ? doc.bookButton.label.trim() : "";
    if (label.length > 30) throw new HttpError(400, "Keep the Book a table button text to 30 characters");
    doc.bookButton.label = label || "Book a table";
  }
  if (body.nav !== undefined) {
    // Links go to a place on this page, a page of this site, or another site: nothing that runs script.
    const links = ((body.nav as { items?: unknown[] })?.items ?? []) as { label?: unknown; href?: unknown; visible?: unknown }[];
    if (links.length > 12) throw new HttpError(400, "The menu can have up to 12 links");
    doc.nav.items.splice(0, doc.nav.items.length);
    for (const link of links) {
      const label = typeof link.label === "string" ? link.label.trim().slice(0, 30) : "";
      const href = typeof link.href === "string" ? link.href.trim() : "";
      if (!label) throw new HttpError(400, "Every menu link needs a name");
      if (!/^(#[A-Za-z0-9_-]+|\/[^\s]*|https?:\/\/[^\s]+)$/.test(href)) {
        throw new HttpError(400, `The link for "${label}" must start with #, / or https://`);
      }
      doc.nav.items.push({ label, href, visible: link.visible !== false });
    }
  }
  if (body.seo !== undefined) {
    const seo = body.seo as Record<string, unknown>;
    const text = (value: unknown, max: number, what: string) => {
      const clean = typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
      if (clean.length > max) throw new HttpError(400, `${what} must be ${max} characters or fewer`);
      return clean;
    };
    const imageUrl = typeof seo.imageUrl === "string" ? seo.imageUrl.trim() : "";
    if (imageUrl && !/^(\/uploads\/|https:\/\/)/.test(imageUrl)) {
      throw new HttpError(400, "The share picture must be an uploaded image or an https:// address");
    }
    doc.set("seo", {
      title: text(seo.title, 70, "The page title"),
      description: text(seo.description, 300, "The description"),
      keywords: text(seo.keywords, 500, "The keywords"),
      imageUrl,
      structuredData: seo.structuredData !== false,
    });
  }
  if (body.embed !== undefined) {
    // Only the owner of the site can save this, so it may hold scripts; it is limited in size and count.
    const items = ((body.embed as { items?: unknown[] })?.items ?? []) as Record<string, unknown>[];
    if (!Array.isArray(items) || items.length > 10) throw new HttpError(400, "You can add up to 10 embed codes");
    doc.set(
      "embed.items",
      items.map((item) => {
        const name = typeof item.name === "string" ? item.name.trim().slice(0, 60) : "";
        const code = typeof item.code === "string" ? item.code : "";
        if (code.length > 20000) throw new HttpError(400, `The code for "${name || "an embed"}" is too long (20,000 characters at most)`);
        const position = item.position === "head" || item.position === "end" ? item.position : "page";
        return { name, code, position, visible: item.visible !== false };
      })
    );
  }
  if (body.scenes !== undefined) {
    // The drawn scenes: plain words only, kept short enough for the drawing they sit by.
    const scenes = (body.scenes ?? {}) as Record<string, Record<string, unknown> | undefined>;
    const words = (value: unknown, max: number, what: string) => {
      const clean = typeof value === "string" ? value.trim() : "";
      if (clean.length > max) throw new HttpError(400, `${what} must be ${max} characters or fewer`);
      return clean;
    };
    const pairs = (value: unknown, what: string) => {
      const list = Array.isArray(value) ? (value as Record<string, unknown>[]) : [];
      if (list.length > 3) throw new HttpError(400, `${what}: up to 3`);
      return list
        .map((item) => ({ title: words(item?.title, 40, `${what} name`), text: words(item?.text, 160, `${what} text`) }))
        .filter((item) => item.title || item.text);
    };
    const jaipur = scenes.jaipur ?? {};
    const tiffin = scenes.tiffin ?? {};
    const kaffi = scenes.kaffi ?? {};
    doc.set("scenes", {
      jaipur: {
        enabled: jaipur.enabled !== false,
        title: words(jaipur.title, 80, "The city section's title"),
        text: words(jaipur.text, 400, "The city section's text"),
        places: pairs(jaipur.places, "Places"),
      },
      tiffin: {
        enabled: tiffin.enabled !== false,
        title: words(tiffin.title, 80, "The tiffin section's title"),
        text: words(tiffin.text, 400, "The tiffin section's text"),
        buttonLabel: words(tiffin.buttonLabel, 30, "The tiffin section's button"),
      },
      kaffi: {
        enabled: kaffi.enabled !== false,
        title: words(kaffi.title, 80, "The coffee section's title"),
        text: words(kaffi.text, 400, "The coffee section's text"),
        steps: pairs(kaffi.steps, "Steps"),
      },
    });
  }
  if (body.buttons !== undefined) {
    // Each button is shown unless switched off; anything but false counts as shown.
    const given = (body.buttons ?? {}) as Record<string, unknown>;
    doc.set(
      "buttons",
      Object.fromEntries(BUTTON_KEYS.map((key) => [key, given[key] !== false]))
    );
  }
  if (body.menu !== undefined) {
    // Prices on the landing page dish cards stay shown unless switched off (an admin page opened before this switch
    // existed sends the menu without it).
    doc.menu.showPrices = (body.menu as { showPrices?: unknown }).showPrices !== false;
  }
  if (body.outlets !== undefined) {
    // Opening hours: both times or neither, as HH:mm; weekend times when they differ; closed days as 0-6.
    const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
    for (const [i, o] of doc.outlets.items.entries()) {
      const name = o.area || o.city || `Outlet ${i + 1}`;
      const pair = (open: string | undefined, close: string | undefined, what: string) => {
        const a = (open ?? "").trim();
        const b = (close ?? "").trim();
        if ((a && !TIME.test(a)) || (b && !TIME.test(b))) throw new HttpError(400, `${name}: ${what} must be a time like 09:30`);
        if (!!a !== !!b) throw new HttpError(400, `${name}: set both the opening and the closing time${what === "the weekend hours" ? " for the weekend" : ""}`);
        if (a && a === b) throw new HttpError(400, `${name}: the opening and closing times are the same`);
        return [a, b];
      };
      [o.openTime, o.closeTime] = pair(o.openTime, o.closeTime, "the hours");
      if (o.weekendDifferent) {
        if (!o.openTime) throw new HttpError(400, `${name}: set the everyday hours before different weekend hours`);
        [o.weekendOpenTime, o.weekendCloseTime] = pair(o.weekendOpenTime, o.weekendCloseTime, "the weekend hours");
        if (!o.weekendOpenTime) throw new HttpError(400, `${name}: set both the opening and the closing time for the weekend`);
      } else {
        o.weekendOpenTime = "";
        o.weekendCloseTime = "";
      }
      const days = Array.from(new Set((o.closedDays ?? []).map(Number))).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6);
      if (days.length === 7) throw new HttpError(400, `${name}: an outlet cannot be closed every day`);
      o.closedDays = days.sort();
      o.daysLabel = (o.daysLabel ?? "").trim().slice(0, 40);
      // The map: a pasted Google Maps embed (only its address is kept), else the map link, else the address.
      const pasted = (o.mapEmbed ?? "").trim();
      const embed = pasted ? embedFromCode(pasted) : "";
      if (pasted && !embed) {
        throw new HttpError(400, `${name}: paste the embed code from Google Maps (Share, then Embed a map)`);
      }
      o.mapEmbed = embed ?? "";
    }
    const restaurant = await Restaurant.findById(req.restaurantId).select("name").lean();
    for (const o of doc.outlets.items) {
      const map = await mapFor(o, restaurant?.name ?? "");
      o.mapSrc = map.src;
      o.mapSource = map.source;
    }
  }
  if (body.footer !== undefined) {
    // The footer's own words: kept short, and a GSTIN, when given, in its 15-character form.
    const f = doc.footer;
    const trim = (value: unknown, max: number, what: string) => {
      const clean = typeof value === "string" ? value.trim() : "";
      if (clean.length > max) throw new HttpError(400, `${what} must be ${max} characters or fewer`);
      return clean;
    };
    for (const key of ["explore", "contact", "social", "order", "info"] as const) {
      f[key].title = trim(f[key].title, 30, "A footer heading");
    }
    if (f.info.lines.length > 6) throw new HttpError(400, "Good to know can have up to 6 lines");
    f.info.lines = f.info.lines
      .map((l) => ({ label: trim(l.label, 30, "A Good to know label"), value: trim(l.value, 80, "A Good to know line") }))
      .filter((l) => l.label || l.value);
    f.copyright = trim(f.copyright, 120, "The copyright line");
    f.fssai = trim(f.fssai, 20, "The FSSAI licence number");
    f.gstin = trim(f.gstin, 15, "The GSTIN").toUpperCase();
    if (f.gstin && !/^[0-9]{2}[A-Z0-9]{13}$/.test(f.gstin)) {
      throw new HttpError(400, "A GSTIN has 15 letters and digits, starting with the 2-digit state code");
    }
  }
  if (doc.reviews) {
    const n = Math.round(Number(doc.reviews.maxItems));
    doc.reviews.maxItems = Number.isFinite(n) ? Math.min(12, Math.max(1, n)) : 6;
  }

  await doc.save();
  res.json(doc);
});
