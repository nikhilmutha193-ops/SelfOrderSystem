import { Request } from "express";

/**
 * Search engines: which pages of the public site may be listed by Google, and the site's own address.
 * The admin, POS, captain, kitchen, inventory, guest ordering, kiosk, bill and display pages are kept out.
 */

/** The public pages that Google may list, with the title shown before the restaurant's name. */
export const INDEXABLE_PAGES: Record<string, string> = {
  "/": "",
  "/menu-card": "Menu card",
  "/book": "Book a table",
  "/feedback": "Feedback",
};

/** Addresses robots.txt asks search engines not to read (staff screens, guest sessions, the API). */
export const BLOCKED_PATHS = [
  "/admin",
  "/pos",
  "/captain",
  "/inventory",
  "/chef",
  "/order",
  "/kiosk",
  "/pickup",
  "/bill/",
  "/display/",
  "/api/",
];

/** The path part of an address as nginx passes it (`/menu-card?x=1` → `/menu-card`), or null when there is none. */
export function cleanPath(raw: unknown): string | null {
  if (typeof raw !== "string" || !raw.startsWith("/")) return null;
  let path = raw.split(/[?#]/)[0];
  try {
    path = decodeURIComponent(path);
  } catch {
    // Keep it as it came.
  }
  path = path.replace(/\/{2,}/g, "/");
  if (path.length > 1) path = path.replace(/\/+$/, "");
  return path || "/";
}

export const isIndexable = (path: string) => Object.prototype.hasOwnProperty.call(INDEXABLE_PAGES, path);

/**
 * The site's address for canonical links and the sitemap: Restaurant Settings → public URL when it is set
 * (the real domain, whatever proxy the request came through), otherwise the address the request came in on.
 */
export function siteOrigin(req: Request, publicUrl?: string | null): string {
  const saved = (publicUrl ?? "").trim();
  if (/^https?:\/\/[^\s/]+/i.test(saved)) {
    try {
      return new URL(saved).origin;
    } catch {
      // Fall through to the request's own address.
    }
  }
  const proto = (req.get("x-forwarded-proto") || req.protocol).split(",")[0].trim();
  const host = (req.get("x-forwarded-host") || req.get("host") || "localhost").split(",")[0].trim();
  return `${proto}://${host}`;
}

export const xmlEscape = (value: string) =>
  value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");
