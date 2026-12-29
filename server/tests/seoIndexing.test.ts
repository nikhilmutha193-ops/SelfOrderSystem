import { beforeAll, describe, expect, it } from "vitest";

import Restaurant from "../src/models/Restaurant";
import { api, bearer, createWorld, loginAdmin } from "./fixtures";

let owner: string;
let restaurantId: string;

beforeAll(async () => {
  const world = await createWorld();
  restaurantId = String(world.restaurantId);
  owner = await loginAdmin();
});

const head = (path?: string) => api().get("/api/landing/seo-head").query(path === undefined ? {} : { path });
const saveLanding = (body: object) => api().put("/api/restaurant/landing-content").set(bearer(owner)).send(body);

describe("search engine tags in the first HTML", () => {
  it("gives the landing page a canonical address, robots, hreflang and share tags", async () => {
    await saveLanding({ seo: { title: "Benne Kaffi", description: "Filter coffee", keywords: "", imageUrl: "/uploads/x.png", structuredData: true } });
    const res = await head("/?utm_source=x&b=1").set("Host", "cafe.test");
    expect(res.status).toBe(200);
    expect(res.text).toContain('<link rel="canonical" href="http://cafe.test/" />');
    expect(res.text).toContain('<meta name="robots" content="index, follow, max-image-preview:large" />');
    expect(res.text).toContain('<link rel="alternate" hreflang="en-IN" href="http://cafe.test/" />');
    expect(res.text).toContain('<link rel="alternate" hreflang="x-default" href="http://cafe.test/" />');
    expect(res.text).toContain('<meta property="og:url" content="http://cafe.test/" />');
    expect(res.text).toContain('<meta name="twitter:card" content="summary_large_image" />');
    expect(res.text).toContain("application/ld+json");
  });

  it("uses Restaurant Settings → public URL for the address when it is set", async () => {
    await Restaurant.updateOne({ _id: restaurantId }, { publicUrl: "https://www.bennekaffi.in/some/path" });
    const res = await head("/feedback/").set("Host", "localhost:8080");
    expect(res.text).toContain('<link rel="canonical" href="https://www.bennekaffi.in/feedback" />');
    expect(res.text).toMatch(/<title>Feedback · .+<\/title>/);
    expect(res.text).not.toContain("application/ld+json");
    await Restaurant.updateOne({ _id: restaurantId }, { publicUrl: "" });
  });

  it("keeps staff, guest and switched-off pages out of search", async () => {
    for (const path of ["/admin/orders", "/pos", "/order/menu", "/bill/abc", "/kiosk", "/display/x", "/no-such-page"]) {
      const res = await head(path);
      expect(res.text).toContain('<meta name="robots" content="noindex, nofollow" />');
      expect(res.text).not.toContain("canonical");
      expect(res.text).not.toContain("og:title");
    }
    // Booking is off and the menu card has no photos in a new world.
    expect((await head("/book")).text).toContain("noindex");
    expect((await head("/menu-card")).text).toContain("noindex");
  });

  it("uses the tagline as the description when none is typed under Google search", async () => {
    await saveLanding({ seo: { title: "", description: "", keywords: "", imageUrl: "" } });
    await Restaurant.updateOne({ _id: restaurantId }, { tagline: "Filter coffee, dosas &\n everything in between" });
    const res = await head("/");
    expect(res.text).toContain('<meta name="description" content="Filter coffee, dosas &amp; everything in between" />');
    await Restaurant.updateOne({ _id: restaurantId }, { tagline: "", aboutText: "word ".repeat(80) });
    const long = (await head("/")).text.match(/name="description" content="([^"]*)"/)?.[1] ?? "";
    expect(long.length).toBeLessThanOrEqual(160);
    expect(long.endsWith("...")).toBe(true);
  });

  it("answers as before when the web server sends no path", async () => {
    const res = await head();
    expect(res.text).toMatch(/^<title>.+<\/title>/);
    expect(res.text).not.toContain("canonical");
    expect(res.text).not.toContain("robots");
  });
});

describe("robots.txt and the sitemaps", () => {
  it("lets the public pages be read and blocks the staff screens", async () => {
    const res = await api().get("/api/landing/robots.txt").set("Host", "cafe.test");
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toContain("text/plain");
    expect(res.text).toContain("User-agent: *\nAllow: /\n");
    for (const p of ["/admin", "/pos", "/captain", "/order", "/api/"]) expect(res.text).toContain(`Disallow: ${p}\n`);
    expect(res.text).not.toContain("Disallow: /menu-card");
    expect(res.text).toContain("Sitemap: http://cafe.test/sitemap.xml");
  });

  it("lists the public pages that exist right now", async () => {
    let res = await api().get("/api/landing/sitemap.xml").set("Host", "cafe.test");
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toContain("application/xml");
    expect(res.text).toContain("<loc>http://cafe.test/</loc>");
    expect(res.text).toContain("<loc>http://cafe.test/feedback</loc>");
    expect(res.text).not.toContain("/book</loc>");
    expect(res.text).not.toContain("/menu-card</loc>");

    await Restaurant.updateOne({ _id: restaurantId }, { "bookingSettings.enabled": true });
    const content = (await api().get("/api/restaurant/landing-content").set(bearer(owner))).body;
    await saveLanding({ menuCard: { ...content.menuCard, images: [{ imageUrl: "/uploads/card.jpg", caption: "" }] } });
    res = await api().get("/api/landing/sitemap.xml").set("Host", "cafe.test");
    expect(res.text).toContain("<loc>http://cafe.test/book</loc>");
    expect(res.text).toContain("<loc>http://cafe.test/menu-card</loc>");
    expect((await head("/book")).text).toContain("index, follow");
    expect((await head("/menu-card")).text).toContain('rel="canonical"');

    const index = await api().get("/api/landing/sitemap_index.xml").set("Host", "cafe.test");
    expect(index.text).toContain("<sitemapindex");
    expect(index.text).toContain("<loc>http://cafe.test/sitemap.xml</loc>");
  });
});
