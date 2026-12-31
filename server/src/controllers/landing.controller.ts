import { Request, Response } from "express";

import { asyncHandler } from "../middleware/errorHandler";
import Award from "../models/Award";
import Category, { ICategory } from "../models/Category";
import FoodItem from "../models/FoodItem";
import PromoBanner from "../models/PromoBanner";
import Restaurant from "../models/Restaurant";
import Review from "../models/Review";
import TeamMember from "../models/TeamMember";
import { syncGoogleReviewsIfStale } from "../utils/reviewSync";
import { HttpError } from "../utils/httpError";
import { BLOCKED_PATHS, INDEXABLE_PAGES, cleanPath, isIndexable, siteOrigin, xmlEscape } from "../utils/seoSite";
import {
  publicPosts,
  publicProfile,
  publicReels,
  refreshIfStale as refreshInstagramIfStale,
} from "../modules/instagram/instagram.service";
import { getOrCreateLandingContent } from "./landingContent.controller";

/** Today's Special dishes, grouped under their real menu category - categories with none of
 *  today's specials are left out rather than shown empty. */
function groupByCategory(items: { categoryId: { toString(): string }; name: string }[], categories: ICategory[]) {
  return categories
    .map((category) => ({
      categoryId: category._id,
      categoryName: category.name,
      items: items.filter((item) => item.categoryId.toString() === category._id.toString()),
    }))
    .filter((group) => group.items.length > 0);
}

const escapeHtml = (value: string) =>
  value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** A page's description when none is typed under Google search: the tagline, else the about text, at most 160 characters. */
export function fallbackDescription(restaurant: { tagline?: string; aboutText?: string } | null | undefined) {
  const text = (restaurant?.tagline || restaurant?.aboutText || "").replace(/\s+/g, " ").trim();
  if (text.length <= 160) return text;
  const cut = text.slice(0, 157);
  return `${cut.slice(0, cut.lastIndexOf(" ") > 100 ? cut.lastIndexOf(" ") : 157)}...`;
}

/** Pages that exist only while the owner uses them: the menu card with photos, booking while it is on. */
function pageIsLive(path: string, content: { menuCard?: { images?: unknown[] } }, bookingOn: boolean) {
  if (path === "/menu-card") return (content.menuCard?.images?.length ?? 0) > 0;
  if (path === "/book") return bookingOn;
  return true;
}

/**
 * The search tags of a page as HTML head lines, from Admin > Landing page > Google search. The client's web server
 * (nginx SSI) puts this into index.html before it is sent, passing the page's address as `path`, so Google sees the
 * title, description, canonical address, robots and hreflang tags in the first HTML, not only after the script ran.
 * A page Google should not list (admin, POS, guest ordering...) gets only its title and a noindex robots tag.
 * Without `path` (an index.html from before) it answers the landing page's tags as it always did.
 */
export const getLandingSeoHead = asyncHandler(async (req: Request, res: Response) => {
  const [restaurant, content] = await Promise.all([
    Restaurant.findById(req.restaurantId).select("name tagline aboutText address logoUrl publicUrl bookingSettings.enabled").lean(),
    getOrCreateLandingContent(req.restaurantId!),
  ]);
  const path = cleanPath(req.query.path);
  const seo = content.seo;
  const name = (restaurant?.name ?? "Restaurant").replace(/\s+/g, " ");
  const send = (lines: string[]) => res.type("html").set("Cache-Control", "public, max-age=60").send(lines.join("\n"));

  const listed = path !== null && isIndexable(path) && pageIsLive(path, content, !!restaurant?.bookingSettings?.enabled);
  if (path !== null && !listed) {
    return send([`<title>${escapeHtml(name)}</title>`, `<meta name="robots" content="noindex, nofollow" />`]);
  }

  const page = path ?? "/";
  const label = INDEXABLE_PAGES[page] ?? "";
  const title = label ? `${label} · ${name}` : seo?.title?.trim() || name;
  // The description typed under Google search, else the restaurant's tagline or about text, so a page is never without one.
  const description = seo?.description?.trim() || (path !== null ? fallbackDescription(restaurant) : "");
  const keywords = seo?.keywords?.trim() ?? "";
  const origin = siteOrigin(req, restaurant?.publicUrl);
  const absolute = (url: string) => (/^https?:\/\//.test(url) ? url : `${origin}${url.startsWith("/") ? "" : "/"}${url}`);
  const image = seo?.imageUrl || restaurant?.logoUrl || "";
  const canonical = `${origin}${page}`;

  const lines = [`<title>${escapeHtml(title)}</title>`];
  const meta = (attr: "name" | "property", key: string, value: string) =>
    value && lines.push(`<meta ${attr}="${key}" content="${escapeHtml(value)}" />`);
  meta("name", "description", description);
  meta("name", "keywords", keywords);
  if (path !== null) {
    meta("name", "robots", "index, follow, max-image-preview:large");
    lines.push(`<link rel="canonical" href="${escapeHtml(canonical)}" />`);
    // The site is in English (India); one language, so both hreflang lines point at this page.
    lines.push(`<link rel="alternate" hreflang="en-IN" href="${escapeHtml(canonical)}" />`);
    lines.push(`<link rel="alternate" hreflang="x-default" href="${escapeHtml(canonical)}" />`);
  }
  if (path !== null || seo?.title || description) {
    meta("property", "og:title", title);
    meta("property", "og:description", description);
    meta("property", "og:type", page === "/" ? "restaurant" : "website");
    if (path !== null) {
      meta("property", "og:url", canonical);
      meta("property", "og:site_name", name);
      meta("property", "og:locale", "en_IN");
    }
    if (image) meta("property", "og:image", absolute(image));
    if (path !== null) {
      meta("name", "twitter:card", image ? "summary_large_image" : "summary");
      meta("name", "twitter:title", title);
      meta("name", "twitter:description", description);
      if (image) meta("name", "twitter:image", absolute(image));
    }
  }
  if (page === "/" && seo?.structuredData !== false && restaurant) {
    const data = {
      "@context": "https://schema.org",
      "@type": "Restaurant",
      name,
      url: `${origin}/`,
      ...(description && { description }),
      ...(keywords && { keywords }),
      ...(restaurant.address && { address: restaurant.address }),
      ...(image && { image: absolute(image) }),
    };
    lines.push(`<script type="application/ld+json">${JSON.stringify(data).replace(/</g, "\\u003c")}</script>`);
  }
  send(lines);
});

/** robots.txt: the public pages may be read; staff screens, guest sessions and the API may not. */
export const getRobotsTxt = asyncHandler(async (req: Request, res: Response) => {
  const restaurant = await Restaurant.findById(req.restaurantId).select("publicUrl").lean();
  const origin = siteOrigin(req, restaurant?.publicUrl);
  const lines = ["User-agent: *", "Allow: /", ...BLOCKED_PATHS.map((p) => `Disallow: ${p}`), "", `Sitemap: ${origin}/sitemap.xml`, ""];
  res.type("text/plain").set("Cache-Control", "public, max-age=3600").send(lines.join("\n"));
});

/** sitemap.xml: the public pages that exist right now (the menu card only with photos, booking only while it is on). */
export const getSitemap = asyncHandler(async (req: Request, res: Response) => {
  const [restaurant, content] = await Promise.all([
    Restaurant.findById(req.restaurantId).select("publicUrl bookingSettings.enabled updatedAt").lean(),
    getOrCreateLandingContent(req.restaurantId!),
  ]);
  const origin = siteOrigin(req, restaurant?.publicUrl);
  const changed = [content.updatedAt, restaurant?.updatedAt].filter(Boolean).map((d) => new Date(d as Date).getTime());
  const lastmod = new Date(changed.length ? Math.max(...changed) : Date.now()).toISOString().slice(0, 10);
  const pages = Object.keys(INDEXABLE_PAGES).filter((p) => pageIsLive(p, content, !!restaurant?.bookingSettings?.enabled));
  const urls = pages.map(
    (p) =>
      `  <url><loc>${xmlEscape(origin + p)}</loc><lastmod>${lastmod}</lastmod><changefreq>${p === "/" ? "daily" : "weekly"}</changefreq><priority>${p === "/" ? "1.0" : "0.6"}</priority></url>`
  );
  const xml = ['<?xml version="1.0" encoding="UTF-8"?>', '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">', ...urls, "</urlset>", ""];
  res.type("application/xml").set("Cache-Control", "public, max-age=3600").send(xml.join("\n"));
});

/** sitemap_index.xml: points at sitemap.xml, for crawlers that look for an index first. */
export const getSitemapIndex = asyncHandler(async (req: Request, res: Response) => {
  const restaurant = await Restaurant.findById(req.restaurantId).select("publicUrl").lean();
  const origin = siteOrigin(req, restaurant?.publicUrl);
  const xml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    `  <sitemap><loc>${xmlEscape(`${origin}/sitemap.xml`)}</loc></sitemap>`,
    "</sitemapindex>",
    "",
  ];
  res.type("application/xml").set("Cache-Control", "public, max-age=3600").send(xml.join("\n"));
});

/** A dish is on the landing page when the owner switched it on, or has not chosen and it is a bestseller. */
export const ON_LANDING = {
  $or: [{ showOnLanding: true }, { showOnLanding: { $exists: false }, isBestseller: true }],
};

export const getLandingPage = asyncHandler(async (req: Request, res: Response) => {
  // Google reviews are copied into the review list (each once), so the admin can hide any of them by hand.
  await syncGoogleReviewsIfStale(req.restaurantId!);
  // Instagram reels are fetched in the background when the last fetch is old; this visitor is never kept waiting.
  void refreshInstagramIfStale(req.restaurantId!).catch(() => undefined);
  const [restaurant, team, bestsellers, todaySpecialItems, categories, banners, reviews, awards, googleDocs, content] =
    await Promise.all([
      Restaurant.findById(req.restaurantId).select("name nameStyle tagline aboutText heroImages logoUrl address timezone bookingSettings.enabled"),
      TeamMember.find({ restaurantId: req.restaurantId, isActive: true }).sort({ sortOrder: 1, createdAt: 1 }),
      FoodItem.find({ restaurantId: req.restaurantId, isActive: true, ...ON_LANDING }).sort({ name: 1 }),
      FoodItem.find({ restaurantId: req.restaurantId, isActive: true, isTodaySpecial: true }).sort({ name: 1 }),
      Category.find({ restaurantId: req.restaurantId, isActive: true }).sort({ name: 1 }),
      // Only the offers whose dates include now (no start = already started, no end = until switched off).
      PromoBanner.find({
        restaurantId: req.restaurantId,
        isActive: true,
        $and: [
          { $or: [{ startAt: null }, { startAt: { $lte: new Date() } }] },
          { $or: [{ endAt: null }, { endAt: { $gt: new Date() } }] },
        ],
      }).sort({ sortOrder: 1, createdAt: 1 }),
      Review.find({ restaurantId: req.restaurantId, isApproved: true, source: { $ne: "google" } })
        .sort({ createdAt: -1 })
        .limit(60),
      Award.find({ restaurantId: req.restaurantId, isActive: true }).sort({ sortOrder: 1, createdAt: 1 }),
      Review.find({ restaurantId: req.restaurantId, isApproved: true, source: "google" })
        .sort({ createdAt: -1 })
        .limit(60),
      getOrCreateLandingContent(req.restaurantId!),
    ]);
  if (!restaurant) throw new HttpError(404, "Restaurant not found");

  // The reels fetched from the Instagram page follow the ones typed in by hand.
  const [fetchedReels, instagramPosts, instagramProfile] = await Promise.all([
    publicReels(req.restaurantId!),
    publicPosts(req.restaurantId!),
    publicProfile(req.restaurantId!),
  ]);
  const page = content.toObject();
  page.reels.items = [...page.reels.items, ...fetchedReels];

  const todaySpecials = groupByCategory(todaySpecialItems, categories);
  const googleReviews = googleDocs.map((r) => ({
    author: r.customerName,
    rating: r.rating,
    text: r.comment,
    relativeDate: r.relativeDate,
    profilePhotoUrl: r.profilePhotoUrl,
  }));

  // The Book a table button shows only while table booking is switched on.
  const booking = { enabled: !!restaurant.bookingSettings?.enabled };
  // The photo posts fetched from Instagram, for "Latest posts" (empty: the page shows its drawn stand-ins).
  res.json({
    restaurant,
    team,
    bestsellers,
    todaySpecials,
    banners,
    reviews,
    awards,
    googleReviews,
    content: page,
    booking,
    instagramPosts,
    // The Instagram page's details for the reels section's profile card (null: the plain logo, handle and Follow).
    instagramProfile,
  });
});
