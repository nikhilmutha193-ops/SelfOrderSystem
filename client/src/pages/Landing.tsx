import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";

import { HtmlEmbed, useHeadEmbeds, useSearchTags } from "../components/HtmlEmbed";
import { Art } from "../features/landing/site/Art";
import { DEFS } from "../features/landing/site/drawings";
import { DEFAULT_SCENES, FALLBACK_DISHES } from "../features/landing/site/content";
import { Dishes } from "../features/landing/site/Dishes";
import { Hero } from "../features/landing/site/Hero";
import { MenuSection, type MenuTab } from "../features/landing/site/MenuSection";
import { Reels } from "../features/landing/site/Reels";
import { Reviews, type Testimonial } from "../features/landing/site/Reviews";
import { JaipurScene, KaffiScene, TiffinScene } from "../features/landing/site/Scenes";
import { Story } from "../features/landing/site/Story";
import { markOfferShown, pickOffer } from "../features/landing/site/offerPick";
import { OrderBand, VisitFooter, type Outlet } from "../features/landing/site/Visit";
import "../features/landing/site/site.css";
import type { LandingContent, LandingData } from "../lib/types";
import { usePublicSettings } from "../lib/usePublicSettings";
import { api, extractErrorMessage } from "../shared/api/client";

const FALLBACK_LOGO = "/landing/logo.jpeg";

/** Up to `limit` testimonials, taking one of the guests' own, then one from Google, and so on. */
function mixTestimonials(own: Testimonial[], google: Testimonial[], limit: number): Testimonial[] {
  const out: Testimonial[] = [];
  for (let i = 0; out.length < limit && (i < own.length || i < google.length); i++) {
    if (i < own.length) out.push(own[i]);
    if (out.length < limit && i < google.length) out.push(google[i]);
  }
  return out;
}

const still = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * The drawings drift a little with the pointer and the scroll (CSS variables --mx, --my and --sy on the page), and the
 * phone menu button slides away while the page is scrolled down.
 */
function useMotion(root: React.RefObject<HTMLDivElement | null>, ready: boolean) {
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    let last = 0;
    const onScroll = () => {
      const top = window.scrollY;
      if (Math.abs(top - last) > 6) {
        el.classList.toggle("bk-reading", top > last && top > 120);
        last = top;
      }
      if (!still()) el.style.setProperty("--sy", Math.min(1000, Math.max(0, top)).toFixed(0));
    };
    const onMove = (e: PointerEvent) => {
      if (e.pointerType === "touch" || still()) return;
      el.style.setProperty("--mx", ((e.clientX / window.innerWidth) * 2 - 1).toFixed(3));
      el.style.setProperty("--my", (Math.min(1, e.clientY / 900) * 2 - 1).toFixed(3));
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    el.addEventListener("pointermove", onMove);
    return () => {
      window.removeEventListener("scroll", onScroll);
      el.removeEventListener("pointermove", onMove);
    };
  }, [root, ready]);
}

export default function Landing() {
  const [data, setData] = useState<LandingData | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [navOpen, setNavOpen] = useState(false);
  const [bannerDismissed, setBannerDismissed] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  // The admin can hide every "Order now" button (for example when staff take all the orders).
  const showOrder = usePublicSettings()?.tableLoginSettings?.showOrderNow !== false;

  useEffect(() => {
    api
      .get<LandingData>("/landing")
      .then((res) => setData(res.data))
      .catch((err) => setLoadError(extractErrorMessage(err)));
  }, []);

  useMotion(root, !!data);

  function dismissBanner() {
    setBannerDismissed(true);
  }

  // One offer per visit, taking turns (features/landing/site/offerPick.ts): chosen once the page data arrives, and
  // shown after its own delay; only then does this device remember it.
  // Picked once per page load: a second arrival of the data (React's development double run, a refetch) must not
  // take another turn.
  const [offer, setOffer] = useState<LandingData["banners"][number] | undefined>(undefined);
  const offerPicked = useRef(false);
  useEffect(() => {
    if (!data || offerPicked.current) return;
    const next = pickOffer(data.banners ?? []);
    if (!next) return;
    const timer = window.setTimeout(() => {
      offerPicked.current = true;
      markOfferShown(next);
      setOffer(next);
    }, Math.max(0, Math.min(30, next.delaySeconds ?? 0)) * 1000);
    return () => window.clearTimeout(timer);
  }, [data]);

  const showBanner = !bannerDismissed && !!offer;
  useEffect(() => {
    document.body.classList.toggle("no-scroll", showBanner);
    return () => document.body.classList.remove("no-scroll");
  }, [showBanner]);

  useEffect(() => {
    if (!showBanner) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") dismissBanner();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [showBanner]);

  // What Google reads (title, description, keywords) and the owner's pasted head code.
  const content = data?.content;
  useSearchTags(content?.seo, data?.restaurant);
  const embeds = (content?.embed?.items ?? []).filter((e) => e.visible !== false && e.code.trim());
  useHeadEmbeds(embeds.filter((e) => e.position === "head").map((e) => e.code));

  if (loadError) {
    return (
      <div className="mx-auto flex min-h-screen max-w-md flex-col items-center justify-center gap-4 px-4 text-center">
        <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{loadError}</p>
        <Link to="/order" className="text-orange-600 hover:underline">
          Continue to ordering &rarr;
        </Link>
      </div>
    );
  }

  if (!data) {
    return <div className="flex min-h-screen items-center justify-center bg-[#123f22] text-[#fff3cf]">Loading...</div>;
  }

  const { restaurant, team, bestsellers, todaySpecials, reviews, awards, googleReviews = [] } = data;
  const activeBanner = showBanner ? offer : undefined;
  const c = data.content as LandingContent | undefined;
  const scenes = { ...DEFAULT_SCENES, ...c?.scenes };
  const logo = restaurant.logoUrl || FALLBACK_LOGO;

  // Sections, in page order, and whether each shows.
  // The owner's dishes (hidden ones left out); the design's six only while the owner has listed none.
  const serveItems = c?.serve.items.length ? c.serve.items.filter((i) => !i.hidden) : FALLBACK_DISHES;
  const showDishes = c?.serve.enabled !== false && serveItems.length > 0;
  const menuTabs: MenuTab[] = [];
  if (c?.menu.enabled !== false && bestsellers.length > 0) {
    menuTabs.push({
      key: "best",
      label: "Best sellers",
      lead: c?.menu.lead ?? "",
      badge: "best",
      dishes: bestsellers.map((b) => ({ ...b, emoji: b.bestsellerEmoji })),
    });
  }
  if (c?.todaySpecial.enabled !== false && todaySpecials.length > 0) {
    menuTabs.push({
      key: "today",
      label: c?.todaySpecial.title || "Today's specials",
      lead: c?.todaySpecial.lead ?? "",
      badge: "today",
      dishes: todaySpecials.flatMap((g) => g.items.map((item) => ({ ...item, group: g.categoryName }))),
    });
  }
  // Switched on but nothing added or fetched yet: the section shows drawn stand-ins (Reels.tsx).
  const showReels = !!c?.reels.enabled;
  const owners = team.filter((m) => m.role === "owner");
  const chefs = team.filter((m) => m.role !== "owner");
  const storyText = c?.story.text || restaurant.aboutText || "";
  // The story is written as paragraphs: a new line starts a new one.
  const storyParagraphs = storyText
    .split(/\n+/)
    .map((p) => p.trim())
    .filter(Boolean);
  const showStory = c?.story.enabled !== false && (storyParagraphs.length > 0 || !!c?.story.quote);
  // Feedback shown on the website (Admin > Feedback > Show on website): guests' own and Google's, taken in turns.
  const testimonials = mixTestimonials(
    reviews.map((r) => ({ key: r._id, rating: r.rating, text: r.comment ?? "", name: r.customerName, google: false })),
    (c?.reviews?.showGoogle === false ? [] : googleReviews).map((g, i) => ({
      key: `g${i}`,
      rating: g.rating,
      text: g.text,
      name: g.author,
      google: true,
    })),
    Number.MAX_SAFE_INTEGER,
  );
  const showReviews = c?.reviews?.enabled !== false && testimonials.length > 0;
  const showVisit = c?.outlets.enabled !== false;
  const outlets: Outlet[] = (c?.outlets.items ?? []).filter((o) => !o.hidden);
  if (!outlets.length && restaurant.address) {
    outlets.push({ city: "", area: "", address: restaurant.address, hours: "", mapUrl: "", comingSoon: false });
  }

  // The top menu and footer links: the owner's own (in their order, hidden ones left out), or one for each section shown.
  const defaultLinks: [string, string][] = [
    ...(menuTabs.length ? [["#menu", "Menu"] as [string, string]] : []),
    ...(showDishes ? [["#dishes", "Dishes"] as [string, string]] : []),
    ...(scenes.kaffi.enabled ? [["#kaffi", "Our kaffi"] as [string, string]] : []),
    ...(showStory ? [["#story", "Our story"] as [string, string]] : []),
    ...(showReels ? [["#reels", "Reels"] as [string, string]] : []),
    ...(showVisit ? [["#visit", "Visit us"] as [string, string]] : []),
  ];
  const navLinks: [string, string][] = c?.nav?.items?.length
    ? c.nav.items.filter((l) => l.visible !== false).map((l) => [l.href, l.label])
    : defaultLinks;

  // The main hero button goes to the order page unless the owner chose another link; it is hidden by its own switch
  // (and, while it still points at the order page, by the "Order now" buttons switch).
  const primaryHref = c?.hero.primaryUrl || "/order";
  const showPrimary = c?.hero.primaryShow !== false && (primaryHref !== "/order" || showOrder);
  // "Book a table" (Admin > Landing page > Book a table button): only while table booking is switched on.
  const bookButton = c?.bookButton;
  const bookOn = !!data.booking?.enabled && bookButton?.show !== false;
  const bookWhere = bookButton?.where ?? "both";
  const hero = c?.hero;
  // Admin → Landing page → Buttons: each is shown unless switched off.
  const shown = (key: keyof NonNullable<LandingContent["buttons"]>) => c?.buttons?.[key] !== false;
  const subtitle = hero?.subtitle || restaurant.tagline || "";
  const headline = hero?.headline && hero.headline !== restaurant.name ? hero.headline : "";

  // The menu card photos have their own page (/menu-card); the landing page only links to it.
  const hasMenuCard = c?.menuCard?.enabled !== false && (c?.menuCard?.images ?? []).some((i) => i.imageUrl);
  // The owners' names are on their cards just below, so the heading does not repeat them.
  const storyTitle = c?.story.title || "Our story";

  return (
    <div className="bk" ref={root}>
      <Art svg={DEFS} className="bk-defs" />

      <Hero
        name={restaurant.name}
        nameStyle={restaurant.nameStyle}
        logo={logo}
        links={navLinks}
        primary={{ show: showPrimary, href: primaryHref, label: hero?.primaryLabel || "Order now" }}
        navPrimary={showPrimary && shown("navOrder")}
        secondary={{
          show: hero?.secondaryShow !== false,
          href: hero?.secondaryUrl || "#menu",
          label: hero?.secondaryLabel || "See the menu",
        }}
        book={{ inHero: bookOn && bookWhere !== "menu", inMenu: bookOn && bookWhere !== "hero", label: bookButton?.label || "Book a table" }}
        eyebrow={{ text: hero?.showEyebrow !== false ? hero?.eyebrow ?? "" : "", color: hero?.eyebrowColor }}
        headline={{ text: hero?.showHeadline !== false ? headline : "", color: hero?.headlineColor }}
        subtitle={{ text: hero?.showSubtitle !== false ? subtitle : "", color: hero?.subtitleColor }}
        navOpen={navOpen}
        setNavOpen={setNavOpen}
      />

      <main id="main">
        {scenes.jaipur.enabled && <JaipurScene scene={scenes.jaipur} />}
        {scenes.tiffin.enabled && <TiffinScene scene={scenes.tiffin} href={menuTabs.length ? "#menu" : "/order"} showButton={shown("tiffinButton")} />}
        {showDishes && (
          <Dishes
            title={c?.serve.title || "Meet the dishes"}
            lead={c?.serve.lead ?? ""}
            hint={c?.serve.hint === "" ? "" : c?.serve.hint || "Tap a dish to know more"}
            dishes={serveItems}
          />
        )}
        {menuTabs.length > 0 && (
          <MenuSection
            eyebrow={c?.menu.eyebrow ?? ""}
            title={c?.menu.title || "The menu"}
            tabs={menuTabs}
            orderButton={showOrder && c?.menu.showCta !== false ? c?.menu.ctaLabel || "See the full menu" : null}
            cardButton={hasMenuCard && c?.menu.showCardButton !== false}
            showPrices={c?.menu.showPrices !== false}
          />
        )}
        {showReels && c && (
          <Reels
            title={c.reels.title || "Reels from our Instagram"}
            lead={c.reels.lead}
            followUrl={c.reels.followUrl}
            followLabel={c.reels.followLabel}
            reels={c.reels.items}
            logo={logo}
            name={restaurant.name}
            posts={data.instagramPosts ?? []}
            profile={data.instagramProfile}
            buttons={{ follow: shown("reelsFollow"), postsFollow: shown("postsFollow"), play: shown("reelPlay") }}
          />
        )}
        {scenes.kaffi.enabled && <KaffiScene scene={scenes.kaffi} />}
        <Story
          show={showStory}
          name={restaurant.name}
          eyebrow={c?.story.eyebrow ?? ""}
          title={storyTitle}
          paragraphs={storyParagraphs}
          quote={c?.story.quote ? { text: c.story.quote, cite: c.story.quoteCite || "" } : null}
          imageUrl={c?.story.imageUrl ?? ""}
          caption={c?.story.caption ?? ""}
          owners={owners}
          team={chefs}
          awards={awards}
        />
        {showReviews && (
          <Reviews
            eyebrow={c?.reviews?.eyebrow ?? ""}
            title={c?.reviews?.title || "What guests say"}
            lead={c?.reviews?.lead ?? ""}
            reviews={testimonials}
            showArrows={shown("reviewArrows")}
          />
        )}
        {c?.partnership.enabled !== false && (
          <OrderBand
            title={c?.partnership.title || "Hungry already?"}
            text={c?.partnership.text ?? "Scan the QR code at your table, or tap below to start your order."}
            button={
              !shown("bandButton")
                ? null
                : c?.partnership.ctaUrl
                ? { href: c.partnership.ctaUrl, label: c.partnership.ctaLabel || "Enquire now" }
                : showOrder
                  ? { href: "/order", label: c?.partnership.ctaLabel || "Start ordering" }
                  : null
            }
          />
        )}
        {embeds
          .filter((e) => e.position === "page")
          .map((e, i) => (
            <section key={`page-${i}`} className="bk-wrap bk-embed">
              <HtmlEmbed html={e.code} />
            </section>
          ))}
      </main>

      <VisitFooter
        showVisit={showVisit}
        eyebrow={c?.outlets.eyebrow ?? ""}
        title={c?.outlets.title || "Come and find us"}
        outlets={outlets}
        orderCard={
          showVisit && c?.outlets.showOrderCard !== false
            ? {
                eyebrow: c?.outlets.orderCardEyebrow ?? "Dining in?",
                title: c?.outlets.orderCardTitle ?? "Order from your table",
                text:
                  c?.outlets.orderCardText ?? "Scan the QR code on your table to browse the menu and order without waiting.",
              }
            : null
        }
        name={restaurant.name}
        logo={logo}
        tagline={c?.footer.tagline || restaurant.tagline || ""}
        links={navLinks}
        contacts={c?.footer.contacts ?? []}
        socials={c?.footer.socials ?? []}
        showOrder={showOrder}
        footer={c?.footer}
        timeZone={restaurant.timezone || "Asia/Kolkata"}
        buttons={{ directions: shown("directions"), menu: shown("outletMenu"), order: shown("orderCardButton") }}
      />

      {embeds
        .filter((e) => e.position === "end")
        .map((e, i) => (
          <HtmlEmbed key={`end-${i}`} html={e.code} />
        ))}

      {activeBanner && (
        <div className="bk-popup" role="dialog" aria-modal="true" aria-label={activeBanner.title || "Offer"}>
          <div className="bk-popup__inner">
            <button type="button" className="bk-popup__close" onClick={dismissBanner} aria-label="Close">
              ✕
            </button>
            <BannerPicture banner={activeBanner} />
          </div>
        </div>
      )}
    </div>
  );
}

function BannerPicture({ banner }: { banner: LandingData["banners"][number] }) {
  const picture = (
    <picture>
      {banner.mobileImageUrl && <source media="(max-width: 767px)" srcSet={banner.mobileImageUrl} />}
      <img className="bk-popup__image" src={banner.desktopImageUrl} alt={banner.title || ""} />
    </picture>
  );
  return banner.linkUrl ? (
    <a href={banner.linkUrl} target="_blank" rel="noopener">
      {picture}
    </a>
  ) : (
    picture
  );
}
