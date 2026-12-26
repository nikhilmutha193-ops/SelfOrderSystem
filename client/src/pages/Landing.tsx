import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";

import type { LandingContent, LandingData } from "../lib/types";
import { usePublicSettings } from "../lib/usePublicSettings";
import { api, extractErrorMessage } from "../shared/api/client";

import { BrandName } from "../shared/ui/BrandName";
import { HtmlEmbed, useHeadEmbeds, useSearchTags } from "../components/HtmlEmbed";
import "../styles/landing/index.css";

const ASSET = "/landing";

const FALLBACK_SLIDE = { desktop: `${ASSET}/desktop_banner.png`, mobile: `${ASSET}/mobile_banner.png` };

const FALLBACK_SERVE = [
  { title: "Benne Dosa", text: "Crisp, golden crepes from hand-ground batter.", imageUrl: `${ASSET}/dosa.png` },
  { title: "Thatte Idli", text: "Soft, plate-sized idlis steamed to order.", imageUrl: `${ASSET}/idly.png` },
  { title: "Vada", text: "Crispy lentil fritters, airy inside and perfectly spiced.", imageUrl: `${ASSET}/vada.png` },
  { title: "Filter Kaffi", text: "Slow decoction, frothy milk, brass dabara.", imageUrl: `${ASSET}/coffee.png` },
];

const VISUALLY_HIDDEN: React.CSSProperties = {
  position: "absolute",
  width: 1,
  height: 1,
  padding: 0,
  margin: -1,
  overflow: "hidden",
  clip: "rect(0, 0, 0, 0)",
  whiteSpace: "nowrap",
  border: 0,
};

/** The links the top menu and the footer start with; Admin > Landing page > Navigation menu replaces them. */
const NAV_LINKS: [string, string][] = [
  ["#serve", "What We Serve"],
  ["#menu", "Menu"],
  ["#story", "Our Story"],
  ["#locations", "Visit Us"],
];

interface Testimonial {
  key: string;
  rating: number;
  text: string;
  name: string;
  google: boolean;
}

/** All the shown reviews in one row: scroll or swipe, or use the arrow buttons. */
function ReviewsCarousel({ children }: { children: React.ReactNode }) {
  const ref = useRef<HTMLUListElement>(null);
  const [edge, setEdge] = useState({ start: true, end: false });
  const update = () => {
    const el = ref.current;
    if (!el) return;
    setEdge({ start: el.scrollLeft <= 4, end: el.scrollLeft + el.clientWidth >= el.scrollWidth - 4 });
  };
  useEffect(() => {
    update();
    const el = ref.current;
    if (!el) return;
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, [children]);
  const go = (direction: 1 | -1) => {
    const el = ref.current;
    if (!el) return;
    // One page of the grid (3 columns on a wide screen, 2 on a phone) at a time.
    el.scrollBy({ left: direction * (el.clientWidth + 16), behavior: "smooth" });
  };
  return (
    <div className="reviews">
      <ul className="reviews__grid" role="list" ref={ref} onScroll={update} tabIndex={0} aria-label="Guest reviews">
        {children}
      </ul>
      {!(edge.start && edge.end) && (
        <>
          <button
            type="button"
            className="reviews__arrow reviews__arrow--prev"
            aria-label="Previous reviews"
            disabled={edge.start}
            onClick={() => go(-1)}
          >
            ‹
          </button>
          <button
            type="button"
            className="reviews__arrow reviews__arrow--next"
            aria-label="Next reviews"
            disabled={edge.end}
            onClick={() => go(1)}
          >
            ›
          </button>
        </>
      )}
    </div>
  );
}

/** A link that stays in the app for a page of this site, jumps for a #section and opens other sites normally. */
function HeroLink({
  href,
  className,
  children,
  onClick,
}: {
  href: string;
  className: string;
  children: React.ReactNode;
  onClick?: () => void;
}) {
  if (href.startsWith("/") && !href.startsWith("//")) {
    return (
      <Link className={className} to={href} onClick={onClick}>
        {children}
      </Link>
    );
  }
  const external = /^https?:\/\//.test(href);
  return (
    <a className={className} href={href} onClick={onClick} {...(external ? { target: "_blank", rel: "noopener" } : {})}>
      {children}
    </a>
  );
}

/** One guest review; a long one is cut after a few lines with a Read more button. */
function ReviewCard({ review }: { review: { rating: number; text?: string; name: string; google?: boolean } }) {
  const [open, setOpen] = useState(false);
  const long = (review.text?.length ?? 0) > 180;
  return (
    <li className="review-card">
      <p className="review-card__stars" aria-label={`${review.rating} out of 5`}>
        {"★".repeat(review.rating)}
      </p>
      {review.text && (
        <p className={`review-card__text${long && !open ? " review-card__text--clamped" : ""}`}>“{review.text}”</p>
      )}
      {long && (
        <button type="button" className="review-card__more" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? "Show less" : "Read more"}
        </button>
      )}
      <p className="review-card__who">
        {review.name}
        {review.google && " · Google review"}
      </p>
    </li>
  );
}

/** Up to `limit` testimonials, taking one of the guests' own, then one from Google, and so on. */
function mixTestimonials(own: Testimonial[], google: Testimonial[], limit: number): Testimonial[] {
  const out: Testimonial[] = [];
  for (let i = 0; out.length < limit && (i < own.length || i < google.length); i++) {
    if (i < own.length) out.push(own[i]);
    if (out.length < limit && i < google.length) out.push(google[i]);
  }
  return out;
}

/** "A", "A & B", "A, B & C". */
function joinNames(names: string[]): string {
  return names.length < 3 ? names.join(" & ") : `${names.slice(0, -1).join(", ")} & ${names[names.length - 1]}`;
}

export default function Landing() {
  const [data, setData] = useState<LandingData | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [scrolled, setScrolled] = useState(false);
  const [navOpen, setNavOpen] = useState(false);
  const [flipped, setFlipped] = useState<string | null>(null);
  const [slide, setSlide] = useState(0);
  const [bannerDismissed, setBannerDismissed] = useState(false);
  // The admin can hide every "Order now" button (for example when staff take all the orders).
  const showOrder = usePublicSettings()?.tableLoginSettings?.showOrderNow !== false;

  useEffect(() => {
    api
      .get<LandingData>("/landing")
      .then((res) => setData(res.data))
      .catch((err) => setLoadError(extractErrorMessage(err)));
  }, []);

  function dismissBanner() {
    setBannerDismissed(true);
    try {
      localStorage.setItem("selforder_banner_dismissed_on", new Date().toDateString());
    } catch {
      /* ignore */
    }
  }

  function wasDismissedToday(): boolean {
    try {
      return localStorage.getItem("selforder_banner_dismissed_on") === new Date().toDateString();
    } catch {
      return false;
    }
  }

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 40);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => {
    document.body.classList.toggle("no-scroll", navOpen);
    return () => document.body.classList.remove("no-scroll");
  }, [navOpen]);

  const showBanner = !bannerDismissed && !wasDismissedToday() && !!data?.banners?.[0];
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

  const editorSlides = data?.content?.hero?.slides?.filter((s) => s.desktopUrl) ?? [];
  const heroSlides = editorSlides.length
    ? editorSlides
    : (data?.restaurant.heroImages ?? []).map((url) => ({ desktopUrl: url, mobileUrl: "" }));
  const heroImages = heroSlides;
  useEffect(() => {
    if (heroImages.length < 2) return;
    const timer = setInterval(() => setSlide((i) => (i + 1) % heroImages.length), 6000);
    return () => clearInterval(timer);
  }, [heroImages.length]);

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
    return <div className="flex min-h-screen items-center justify-center text-slate-400">Loading...</div>;
  }

  const { restaurant, team, bestsellers, todaySpecials, banners, reviews, awards, googleReviews = [] } = data;
  const activeBanner = showBanner ? banners[0] : undefined;
  const c = data.content as LandingContent | undefined;
  // A restaurant can have several owners: Our Story introduces all of them, and the team section features each one large.
  const owners = team.filter((m) => m.role === "owner");
  const founder = owners[0];
  const manyOwners = owners.length > 1;
  const chefs = team.filter((m) => m.role !== "owner");
  // Feedback shown on the website (Admin > Feedback > Show on website): guests' own and Google's, taken in turns.
  const testimonials = mixTestimonials(
    reviews.map((r) => ({ key: r._id, rating: r.rating, text: r.comment, name: r.customerName, google: false })),
    (c?.reviews?.showGoogle === false ? [] : googleReviews).map((g, i) => ({
      key: `g${i}`,
      rating: g.rating,
      text: g.text,
      name: g.author,
      google: true,
    })),
    Number.MAX_SAFE_INTEGER,
  );
  // The top menu and footer links: the owner's own (in their order, hidden ones left out) or the standard ones.
  const customNav = (c?.nav?.items ?? []).filter((l) => l.visible !== false);
  const navLinks: [string, string][] = c?.nav?.items?.length
    ? customNav.map((l) => [l.href, l.label])
    : NAV_LINKS;
  // The menu card photos have their own page (/menu-card); the landing page only links to it.
  const hasMenuCard = c?.menuCard?.enabled !== false && (c?.menuCard?.images ?? []).some((i) => i.imageUrl);
  // The buttons under the menu highlights; each can be switched off in Admin > Landing page > Menu highlights.
  const showOrderButton = showOrder && c?.menu.showCta !== false;
  const showCardButton = hasMenuCard && c?.menu.showCardButton !== false;
  const logo = restaurant.logoUrl || `${ASSET}/logo.jpeg`;

  const serveItems = c?.serve.items.length ? c.serve.items : FALLBACK_SERVE;
  // The main hero button goes to the order page unless the owner chose another link; it is hidden by its own switch
  // (and, while it still points at the order page, by the "Order now" buttons switch).
  const primaryHref = c?.hero.primaryUrl || "/order";
  const showPrimary = c?.hero.primaryShow !== false && (primaryHref !== "/order" || showOrder);
  // "Book a table" (Admin > Landing page > Book a table button): only while table booking is switched on.
  const bookButton = c?.bookButton;
  const bookOn = !!data.booking?.enabled && bookButton?.show !== false;
  const bookLabel = bookButton?.label || "Book a table";
  const bookInHero = bookOn && (bookButton?.where ?? "both") !== "menu";
  const bookInMenu = bookOn && (bookButton?.where ?? "both") !== "hero";
  const heroSubtitle = c?.hero.subtitle || restaurant.tagline || "";
  const storyText = c?.story.text || restaurant.aboutText || "";
  // The story is written as paragraphs: a new line starts a new one.
  const storyParagraphs = storyText
    .split(/\n+/)
    .map((p) => p.trim())
    .filter(Boolean);
  const storyTitle = c?.story.title || (founder ? `Meet ${joinNames(owners.map((o) => o.name))}` : "Our journey");
  // One photo for the story; with several owners and no photo chosen in the admin, each owner shows with their own.
  const storyImage = c?.story.imageUrl || (manyOwners ? "" : founder?.photoUrl) || "";
  const ownerPhotos = !c?.story.imageUrl && manyOwners ? owners : [];
  const storyQuotes: { text: string; cite: string }[] = c?.story.quote
    ? [{ text: c.story.quote, cite: c.story.quoteCite || "" }]
    : owners
        .filter((o) => o.bio)
        .map((o) => ({ text: o.bio ?? "", cite: `${o.name}${o.title ? `, ${o.title}` : ""}` }));
  const outletItems = (c?.outlets.items ?? []).filter((o) => !o.hidden);
  const showOrderCard = c?.outlets.showOrderCard !== false;

  const heroClassName = [
    "hero",
    c?.hero.verticalAlignMobile && `hero--valign-mobile-${c.hero.verticalAlignMobile}`,
    c?.hero.verticalAlignDesktop && `hero--valign-desktop-${c.hero.verticalAlignDesktop}`,
  ]
    .filter(Boolean)
    .join(" ");

  const heroContentClassName = [
    "container hero__content",
    c?.hero.textAlignMobile && `hero__content--mobile-${c.hero.textAlignMobile}`,
    c?.hero.textAlignDesktop && `hero__content--desktop-${c.hero.textAlignDesktop}`,
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div className="bk-landing">
      <header className={`header${scrolled ? " header--scrolled" : ""}${navOpen ? " header--open" : ""}`} id="header">
        <div className="container header__inner">
          <a className="header__logo" href="#top" aria-label={`${restaurant.name} - home`}>
            <img className="header__logo-img" src={logo} alt="" width={48} height={48} />
            <span className="header__logo-text">
              <BrandName name={restaurant.name} parts={restaurant.nameStyle} />
            </span>
          </a>

          <button
            className={`nav__toggle${navOpen ? " nav__toggle--active" : ""}`}
            type="button"
            aria-label={navOpen ? "Close menu" : "Open menu"}
            aria-expanded={navOpen}
            aria-controls="primary-nav"
            onClick={() => setNavOpen((v) => !v)}
          >
            <span className="nav__toggle-bar" />
            <span className="nav__toggle-bar" />
            <span className="nav__toggle-bar" />
          </button>

          <nav className={`nav${navOpen ? " nav--open" : ""}`} id="primary-nav" aria-label="Primary">
            <ul className="nav__list">
              {navLinks.map(([href, label]) => (
                <li className="nav__item" key={`${href}-${label}`}>
                  {href.startsWith("/") ? (
                    <Link className="nav__link" to={href} onClick={() => setNavOpen(false)}>
                      {label}
                    </Link>
                  ) : (
                    <a className="nav__link" href={href} onClick={() => setNavOpen(false)}>
                      {label}
                    </a>
                  )}
                </li>
              ))}
              {bookInMenu && (
                <li className="nav__item">
                  <Link className="nav__link nav__link--book" to="/book" onClick={() => setNavOpen(false)} data-testid="nav-book">
                    {bookLabel}
                  </Link>
                </li>
              )}
              {showPrimary && (
                <li className="nav__item">
                  <HeroLink className="nav__link nav__link--cta" href={primaryHref} onClick={() => setNavOpen(false)}>
                    {c?.hero.primaryLabel || "Order Now"}
                  </HeroLink>
                </li>
              )}
            </ul>
          </nav>
        </div>
      </header>

      <main id="main">
        <section className={heroClassName} id="top" aria-labelledby="hero-title">
          <div className="hero__slides" id="hero-slides">
            {heroSlides.length > 0 ? (
              heroSlides.map((s, i) => (
                <picture key={s.desktopUrl + i} className={`hero__slide${i === slide ? " hero__slide--active" : ""}`}>
                  {s.mobileUrl && <source media="(max-width: 767px)" srcSet={s.mobileUrl} />}
                  <img className="hero__img" src={s.desktopUrl} alt="" />
                </picture>
              ))
            ) : (
              <picture className="hero__slide hero__slide--active">
                <source media="(max-width: 767px)" srcSet={FALLBACK_SLIDE.mobile} />
                <img className="hero__img" src={FALLBACK_SLIDE.desktop} alt="" />
              </picture>
            )}
          </div>

          <div className="hero__overlay" />
          <img className="hero__light" src={`${ASSET}/light.png`} alt="" aria-hidden="true" />

          <div className={heroContentClassName}>
            {c?.hero.showEyebrow !== false && c?.hero.eyebrow && (
              <p className="hero__eyebrow" style={c.hero.eyebrowColor ? { color: c.hero.eyebrowColor } : undefined}>
                {c.hero.eyebrow}
              </p>
            )}
            <h1
              className="hero__title"
              id="hero-title"
              style={{
                ...(c?.hero.headlineColor ? { color: c.hero.headlineColor } : undefined),
                ...(c?.hero.showHeadline === false ? VISUALLY_HIDDEN : undefined),
              }}
            >
              {c?.hero.headline || <BrandName name={restaurant.name} parts={restaurant.nameStyle} />}
            </h1>
            {c?.hero.showSubtitle !== false && heroSubtitle && (
              <p className="hero__subtitle" style={c?.hero.subtitleColor ? { color: c.hero.subtitleColor } : undefined}>
                {heroSubtitle}
              </p>
            )}
            <div className="hero__actions">
              {showPrimary && (
                <HeroLink className="btn btn--primary btn--lg" href={primaryHref}>
                  {c?.hero.primaryLabel || "Order Now"}
                </HeroLink>
              )}
              {c?.hero.secondaryShow !== false && (
                <HeroLink className="btn btn--secondary btn--lg" href={c?.hero.secondaryUrl || "#menu"}>
                  {c?.hero.secondaryLabel || "Explore Menu"}
                </HeroLink>
              )}
              {bookInHero && (
                <Link className="btn btn--secondary btn--lg hero__book" to="/book" data-testid="hero-book">
                  {bookLabel}
                </Link>
              )}
            </div>
          </div>
        </section>

        {c?.serve.enabled !== false && (
          <section className="section serve" id="serve" aria-labelledby="serve-title">
            <div className="container">
              <header className="section__header section__header--center">
                <h2 className="section__title section__title--display" id="serve-title">
                  {c?.serve.title || "What We Serve"}
                </h2>
                {c?.serve.lead && <p className="section__lead">{c.serve.lead}</p>}
              </header>

              <ul className="serve__grid" role="list">
                {serveItems.map((item, i) => (
                  <li
                    className={`food-card${flipped === `${item.title}-${i}` ? " food-card--flipped" : ""}`}
                    key={`${item.title}-${i}`}
                  >
                    <button
                      className="food-card__inner"
                      type="button"
                      aria-expanded={flipped === `${item.title}-${i}`}
                      aria-label={`${item.title} - tap for details`}
                      onClick={() => setFlipped((cur) => (cur === `${item.title}-${i}` ? null : `${item.title}-${i}`))}
                    >
                      <span className="food-card__face food-card__face--front">
                        {item.imageUrl ? (
                          <img className="food-card__img" src={item.imageUrl} alt="" loading="lazy" />
                        ) : (
                          <span className="placeholder">{item.title}</span>
                        )}
                      </span>
                      <span className="food-card__face food-card__face--back">
                        <span className="food-card__title">{item.title}</span>
                        <span className="food-card__text">{item.text}</span>
                        <span className="food-card__rule" aria-hidden="true" />
                      </span>
                    </button>
                  </li>
                ))}
              </ul>

              {c?.serve.hint !== "" && <p className="serve__hint">{c?.serve.hint || "Tap a dish to know more"}</p>}
            </div>
          </section>
        )}

        {c?.menu.enabled !== false && bestsellers.length > 0 && (
          <section className="section menu" id="menu" aria-labelledby="menu-title">
            <div className="container">
              <header className="section__header">
                {c?.menu.eyebrow && <p className="section__eyebrow">{c.menu.eyebrow}</p>}
                <h2 className="section__title" id="menu-title">
                  {c?.menu.title || "Crowd favourites"}
                </h2>
                {c?.menu.lead && <p className="section__lead">{c.menu.lead}</p>}
              </header>

              <ul className="menu-cards" role="list">
                {bestsellers.map((item) => (
                  <li className="menu-card" key={item._id}>
                    {item.imageUrl ? (
                      <img className="menu-card__img" src={item.imageUrl} alt={item.name} loading="lazy" />
                    ) : (
                      <div className="menu-card__img menu-card__img--empty" role="img" aria-label={item.name}>
                        {item.name.charAt(0).toUpperCase()}
                      </div>
                    )}
                    <div className="menu-card__body">
                      <p className="menu-card__name">
                        {item.bestsellerEmoji ? `${item.bestsellerEmoji} ` : ""}
                        {item.name}
                      </p>
                      {item.description && <p className="menu-card__desc">{item.description}</p>}
                      <p className="menu-card__price">₹{item.price.toFixed(2)}</p>
                    </div>
                  </li>
                ))}
              </ul>

              {(showOrderButton || showCardButton) && (
                <div className="menu__footer">
                  {showOrderButton && (
                    <Link className="btn btn--primary btn--lg" to="/order">
                      {c?.menu.ctaLabel || "See the full menu"}
                    </Link>
                  )}
                  {showCardButton && (
                    <Link className={`btn btn--lg ${showOrderButton ? "btn--outline" : "btn--primary"}`} to="/menu-card">
                      View the menu card
                    </Link>
                  )}
                </div>
              )}
            </div>
          </section>
        )}

        {c?.todaySpecial.enabled !== false && todaySpecials.length > 0 && (
          <section className="section menu" id="today-special" aria-labelledby="today-special-title">
            <div className="container">
              <header className="section__header">
                {c?.todaySpecial.eyebrow && <p className="section__eyebrow">{c.todaySpecial.eyebrow}</p>}
                <h2 className="section__title" id="today-special-title">
                  {c?.todaySpecial.title || "Today's Specials"}
                </h2>
                {c?.todaySpecial.lead && <p className="section__lead">{c.todaySpecial.lead}</p>}
              </header>

              <div className="menu__grid">
                {todaySpecials.map((group) => (
                  <div className="menu__category" key={group.categoryId}>
                    <h3 className="menu__category-title">{group.categoryName}</h3>
                    <ul role="list">
                      {group.items.map((item) => (
                        <li className="menu-item" key={item._id}>
                          <div className="menu-item__info">
                            <p className="menu-item__name">{item.name}</p>
                            {item.description && <p className="menu-item__desc">{item.description}</p>}
                          </div>
                          <p className="menu-item__price">₹{item.price.toFixed(2)}</p>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            </div>
          </section>
        )}

        {c?.reels.enabled && c.reels.items.length > 0 && (
          <section className="section reels" id="gallery" aria-labelledby="reels-title">
            <div className="container">
              <header className="section__header section__header--center">
                <h2 className="section__title section__title--display reels__title" id="reels-title">
                  {c.reels.title}
                </h2>
                {c.reels.lead && <p className="section__lead reels__lead">{c.reels.lead}</p>}
              </header>

              <ul className="reels__grid" role="list">
                {c.reels.items.map((reel, i) => (
                  <li className="reel-card" key={i}>
                    <a
                      className="reel-card__link"
                      href={reel.url || "#"}
                      target={reel.url ? "_blank" : undefined}
                      rel="noopener"
                      aria-label={reel.caption}
                    >
                      {reel.imageUrl ? (
                        <img className="reel-card__media" src={reel.imageUrl} alt="" loading="lazy" />
                      ) : (
                        <span className="reel-card__media placeholder placeholder--dark" aria-hidden="true" />
                      )}
                      <span className="reel-card__shade" aria-hidden="true" />
                      <span className="reel-card__play" aria-hidden="true" />
                      <span className="reel-card__caption">{reel.caption}</span>
                    </a>
                  </li>
                ))}
              </ul>

              {c.reels.followUrl && (
                <div className="reels__footer">
                  <a className="btn btn--light" href={c.reels.followUrl} target="_blank" rel="noopener">
                    {c.reels.followLabel || "Follow us"}
                  </a>
                </div>
              )}
            </div>
          </section>
        )}

        {c?.story.enabled !== false && (storyText || storyQuotes.length > 0) && (
          <section className="section section--tinted story" id="story" aria-labelledby="story-title">
            <div className="container story__inner">
              <figure className="story__media">
                {ownerPhotos.length > 0 ? (
                  <div className="story__owners">
                    {ownerPhotos.map((owner) => (
                      <div className="story__owner" key={owner._id}>
                        {owner.photoUrl ? (
                          <img className="story__owner-img" src={owner.photoUrl} alt={owner.name} loading="lazy" />
                        ) : (
                          <div className="story__owner-img story__owner-img--empty" role="img" aria-label={owner.name}>
                            {owner.name.charAt(0).toUpperCase()}
                          </div>
                        )}
                        <p className="story__owner-name">{owner.name}</p>
                        {owner.title && <p className="story__owner-title">{owner.title}</p>}
                      </div>
                    ))}
                  </div>
                ) : storyImage ? (
                  <img className="story__img" src={storyImage} alt={storyTitle} />
                ) : (
                  <div className="story__img placeholder placeholder--tall" role="img" aria-label={restaurant.name}>
                    {restaurant.name}
                  </div>
                )}
                {(c?.story.caption || (founder && !manyOwners)) && (
                  <figcaption className="story__caption">{c?.story.caption || founder?.name}</figcaption>
                )}
              </figure>

              <div className="story__content">
                {c?.story.eyebrow && <p className="section__eyebrow">{c.story.eyebrow}</p>}
                <h2 className="section__title" id="story-title">
                  {storyTitle}
                </h2>
                {storyParagraphs.map((paragraph, i) => (
                  <p className="story__text" key={i}>
                    {paragraph}
                  </p>
                ))}
                {storyQuotes.map((quote) => (
                  <blockquote className="story__quote" key={quote.cite + quote.text}>
                    {quote.text}
                    {quote.cite && <cite className="story__cite">{quote.cite}</cite>}
                  </blockquote>
                ))}
              </div>
            </div>
          </section>
        )}

        {chefs.length > 0 && (
          <section className="section" id="team" aria-labelledby="team-title">
            <div className="container">
              <header className="section__header section__header--center">
                <p className="section__eyebrow">The people behind the food</p>
                <h2 className="section__title" id="team-title">
                  Our Team
                </h2>
              </header>
              <ul className="team__grid" role="list">
                {chefs.map((member) => (
                  <li className="team__member" key={member._id}>
                    {member.photoUrl ? (
                      <img className="team__photo" src={member.photoUrl} alt={member.name} loading="lazy" />
                    ) : (
                      <div className="team__photo team__initial" role="img" aria-label={member.name}>
                        {member.name.charAt(0).toUpperCase()}
                      </div>
                    )}
                    <p className="team__name">{member.name}</p>
                    {member.title && <p className="team__role">{member.title}</p>}
                  </li>
                ))}
              </ul>
            </div>
          </section>
        )}

        {awards.length > 0 && (
          <section className="section" id="awards" aria-labelledby="awards-title">
            <div className="container">
              <header className="section__header section__header--center">
                <p className="section__eyebrow">Recognition</p>
                <h2 className="section__title" id="awards-title">
                  Awards &amp; Recognition
                </h2>
              </header>
              <ul className="outlets__grid" role="list">
                {awards.map((award) => (
                  <li className="outlet-card" key={award._id}>
                    {award.year && <p className="outlet-card__city">{award.year}</p>}
                    <h3 className="outlet-card__area">{award.title}</h3>
                    {award.issuer && <p className="outlet-card__hours">{award.issuer}</p>}
                    {award.description && <p className="outlet-card__address">{award.description}</p>}
                  </li>
                ))}
              </ul>
            </div>
          </section>
        )}

        {c?.reviews?.enabled !== false && testimonials.length > 0 && (
          <section className="section section--tinted" id="reviews" aria-labelledby="reviews-title">
            <div className="container">
              <header className="section__header section__header--center">
                <p className="section__eyebrow">{c?.reviews?.eyebrow ?? "Testimonials"}</p>
                <h2 className="section__title" id="reviews-title">
                  {c?.reviews?.title || "What our guests say"}
                </h2>
                {c?.reviews?.lead && <p className="section__lead">{c.reviews.lead}</p>}
              </header>
              <ReviewsCarousel>
                {testimonials.map((review) => (
                  <ReviewCard key={review.key} review={review} />
                ))}
              </ReviewsCarousel>
            </div>
          </section>
        )}

        {c?.outlets.enabled !== false && (
          <section className="section outlets" id="locations" aria-labelledby="outlets-title">
            <div className="container">
              <header className="section__header">
                <p className="section__eyebrow">{c?.outlets.eyebrow || "Visit Us"}</p>
                <h2 className="section__title" id="outlets-title">
                  {c?.outlets.title || "Find us"}
                </h2>
              </header>

              <ul className="outlets__grid" role="list">
                {outletItems.length > 0
                  ? outletItems.map((o, i) => (
                      <li className={`outlet-card${o.comingSoon ? " outlet-card--soon" : ""}`} key={i}>
                        {o.city && <p className="outlet-card__city">{o.city}</p>}
                        {o.area && <h3 className="outlet-card__area">{o.area}</h3>}
                        {o.address && <address className="outlet-card__address">{o.address}</address>}
                        {o.hours && <p className="outlet-card__hours">{o.hours}</p>}
                        {o.mapUrl && (
                          <a className="btn btn--outline btn--block" href={o.mapUrl} target="_blank" rel="noopener">
                            Get Directions
                          </a>
                        )}
                      </li>
                    ))
                  : restaurant.address && (
                      <li className="outlet-card">
                        <p className="outlet-card__city">{restaurant.name}</p>
                        <address className="outlet-card__address">{restaurant.address}</address>
                        <a
                          className="btn btn--outline btn--block"
                          href={`https://maps.google.com/?q=${encodeURIComponent(`${restaurant.name} ${restaurant.address}`)}`}
                          target="_blank"
                          rel="noopener"
                        >
                          Get Directions
                        </a>
                      </li>
                    )}

                {showOrderCard && (
                  <li className="outlet-card outlet-card--soon">
                    <p className="outlet-card__city">{c?.outlets.orderCardEyebrow ?? "Dining in?"}</p>
                    <h3 className="outlet-card__area">{c?.outlets.orderCardTitle ?? "Order from your table"}</h3>
                    <p className="outlet-card__address">
                      {c?.outlets.orderCardText ??
                        "Scan the QR code on your table to browse the menu and order without waiting."}
                    </p>
                    {showOrder && (
                      <Link className="btn btn--primary btn--block" to="/order">
                        Start Ordering
                      </Link>
                    )}
                  </li>
                )}
              </ul>
            </div>
          </section>
        )}

        {c?.partnership.enabled !== false && (
          <section className="cta-band" id="partnership" aria-labelledby="cta-title">
            <div className="container cta-band__inner">
              <div>
                <h2 className="cta-band__title" id="cta-title">
                  {c?.partnership.title || "Hungry already?"}
                </h2>
                <p className="cta-band__text">
                  {c?.partnership.text || "Scan the QR code at your table, or tap below to start your order."}
                </p>
              </div>
              {c?.partnership.ctaUrl ? (
                <a className="btn btn--light btn--lg" href={c.partnership.ctaUrl} target="_blank" rel="noopener">
                  {c.partnership.ctaLabel || "Enquire now"}
                </a>
              ) : (
                showOrder && (
                  <Link className="btn btn--light btn--lg" to="/order">
                    {c?.partnership.ctaLabel || "Start Ordering"}
                  </Link>
                )
              )}
            </div>
          </section>
        )}
        {embeds
          .filter((e) => e.position === "page")
          .map((e, i) => (
            <section key={`page-${i}`} className="container" style={{ paddingBlock: "2rem" }}>
              <HtmlEmbed html={e.code} />
            </section>
          ))}
      </main>

      <footer className="footer" id="footer">
        <div className="container footer__inner">
          <div className="footer__col footer__col--brand">
            <a className="footer__logo" href="#top">
              <img className="footer__logo-img" src={logo} alt={restaurant.name} width={64} height={64} />
            </a>
            {(c?.footer.tagline || restaurant.tagline) && (
              <p className="footer__tagline">{c?.footer.tagline || restaurant.tagline}</p>
            )}
          </div>

          <nav className="footer__col" aria-labelledby="footer-links-title">
            <h3 className="footer__heading" id="footer-links-title">
              Quick Links
            </h3>
            <ul className="footer__list" role="list">
              {navLinks.map(([href, label]) => (
                <li key={`${href}-${label}`}>
                  {href.startsWith("/") ? (
                    <Link className="footer__link" to={href}>
                      {label}
                    </Link>
                  ) : (
                    <a className="footer__link" href={href}>
                      {label}
                    </a>
                  )}
                </li>
              ))}
            </ul>
          </nav>

          {(c?.footer.contacts.length || restaurant.address) && (
            <div className="footer__col">
              <h3 className="footer__heading">Contact</h3>
              {c?.footer.contacts.length ? (
                <ul className="footer__list" role="list">
                  {c.footer.contacts.map((link, i) => (
                    <li key={i}>
                      <a className="footer__link" href={link.url}>
                        {link.label}
                      </a>
                    </li>
                  ))}
                </ul>
              ) : (
                <address className="footer__tagline">{restaurant.address}</address>
              )}
            </div>
          )}

          {c?.footer.socials.length ? (
            <div className="footer__col">
              <h3 className="footer__heading">Follow Us</h3>
              <ul className="footer__list" role="list">
                {c.footer.socials.map((link, i) => (
                  <li key={i}>
                    <a className="footer__link" href={link.url} target="_blank" rel="noopener">
                      {link.label}
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          ) : showOrder ? (
            <div className="footer__col">
              <h3 className="footer__heading">Order</h3>
              <ul className="footer__list" role="list">
                <li>
                  <Link className="footer__link" to="/order">
                    Start your order
                  </Link>
                </li>
              </ul>
            </div>
          ) : null}
        </div>

        <div className="footer__bottom">
          <div className="container">
            <p className="footer__copy">
              &copy; {new Date().getFullYear()} {restaurant.name}. All rights reserved.
            </p>
          </div>
        </div>
      </footer>

      {embeds
        .filter((e) => e.position === "end")
        .map((e, i) => (
          <HtmlEmbed key={`end-${i}`} html={e.code} />
        ))}

      {activeBanner && (
        <div
          className="popup-banner"
          role="dialog"
          aria-modal="true"
          aria-label={activeBanner.title || "Offer"}
          onClick={(e) => {
            if (e.target === e.currentTarget) dismissBanner();
          }}
        >
          <div className="popup-banner__inner">
            <button type="button" className="popup-banner__close" onClick={dismissBanner} aria-label="Close">
              ✕
            </button>
            {activeBanner.linkUrl ? (
              <a href={activeBanner.linkUrl} target="_blank" rel="noopener">
                <picture>
                  {activeBanner.mobileImageUrl && (
                    <source media="(max-width: 767px)" srcSet={activeBanner.mobileImageUrl} />
                  )}
                  <img
                    className="popup-banner__image"
                    src={activeBanner.desktopImageUrl}
                    alt={activeBanner.title || ""}
                  />
                </picture>
              </a>
            ) : (
              <picture>
                {activeBanner.mobileImageUrl && (
                  <source media="(max-width: 767px)" srcSet={activeBanner.mobileImageUrl} />
                )}
                <img
                  className="popup-banner__image"
                  src={activeBanner.desktopImageUrl}
                  alt={activeBanner.title || ""}
                />
              </picture>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
