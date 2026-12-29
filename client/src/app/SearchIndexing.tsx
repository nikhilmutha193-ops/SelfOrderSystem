import { useEffect } from "react";
import { useLocation } from "react-router-dom";

/**
 * Search engine tags that follow the page: a canonical address, hreflang and `index` on the public pages, and
 * `noindex` on everything else (admin, POS, captain, kitchen, guest ordering, kiosk, bills, displays).
 *
 * On the Docker / nginx deployment the server already puts these into the first HTML for the page that was asked
 * for (GET /api/landing/seo-head?path=...), with the site address from Restaurant Settings → public URL; they are
 * left alone for that page. This keeps them right after moving around inside the app, and sets them where there is
 * no nginx (Vercel). Keep the list in step with INDEXABLE_PAGES in server/src/utils/seoSite.ts.
 */
const INDEXABLE = new Set(["/", "/menu-card", "/book", "/feedback"]);

const FIRST_PATH = typeof window === "undefined" ? "" : window.location.pathname;
let serverTags =
  typeof document !== "undefined" && !!document.head.querySelector('meta[name="robots"], link[rel="canonical"]');

/** The site address the server used (Restaurant Settings → public URL), kept for later pages; "" without nginx. */
const SERVER_ORIGIN = (() => {
  try {
    const href = typeof document === "undefined" ? "" : document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]')?.href;
    return href ? new URL(href).origin : "";
  } catch {
    return "";
  }
})();

function clean(path: string) {
  return path.length > 1 ? path.replace(/\/+$/, "") || "/" : "/";
}

function upsert(selector: string, make: () => HTMLElement, attr: string, value: string) {
  let el = document.head.querySelector<HTMLElement>(selector);
  if (!el) {
    el = make();
    document.head.appendChild(el);
  }
  el.setAttribute(attr, value);
}

function link(rel: string, href: string, hreflang?: string) {
  const selector = hreflang ? `link[rel="${rel}"][hreflang="${hreflang}"]` : `link[rel="${rel}"]:not([hreflang])`;
  upsert(
    selector,
    () => {
      const el = document.createElement("link");
      el.rel = rel;
      if (hreflang) el.hreflang = hreflang;
      return el;
    },
    "href",
    href
  );
}

function meta(attr: "name" | "property", key: string, value: string) {
  upsert(
    `meta[${attr}="${key}"]`,
    () => {
      const el = document.createElement("meta");
      el.setAttribute(attr, key);
      return el;
    },
    "content",
    value
  );
}

export function SearchIndexing() {
  const { pathname } = useLocation();
  useEffect(() => {
    // The server wrote the tags for the page that was first opened; it knows more (the public URL, whether
    // booking is on or the menu card has photos), so they stay.
    // Only on the first load: after moving to another page they are this component's to keep right.
    const keepServer = serverTags && pathname === FIRST_PATH;
    serverTags = false;
    if (keepServer) return;
    const path = clean(pathname);
    if (!INDEXABLE.has(path)) {
      meta("name", "robots", "noindex, nofollow");
      document.head
        .querySelectorAll('link[rel="canonical"], link[rel="alternate"][hreflang], meta[property="og:url"]')
        .forEach((el) => el.remove());
      return;
    }
    const origin = SERVER_ORIGIN || window.location.origin;
    const url = `${origin}${path}`;
    meta("name", "robots", "index, follow, max-image-preview:large");
    link("canonical", url);
    link("alternate", url, "en-IN");
    link("alternate", url, "x-default");
    meta("property", "og:url", url);
  }, [pathname]);
  return null;
}
