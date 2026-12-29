import { useEffect, useLayoutEffect, useRef, type CSSProperties } from "react";
import { Link } from "react-router-dom";

import { BrandName, partStyle } from "../../../shared/ui/BrandName";
import type { RestaurantNamePart } from "../../../lib/types";
import { Art, MenuIcon, SiteLink } from "./Art";
import { IDLI, LEAF_LEFT, LEAF_RIGHT, PLATE_LEFT, PLATE_RIGHT, POUR, VADA, WORD_BENNE, WORD_KAFFI } from "./drawings";
import { isBenneKaffi } from "./content";

export interface HeroButton {
  show: boolean;
  href: string;
  label: string;
}

export interface HeroProps {
  name: string;
  nameStyle?: RestaurantNamePart[];
  logo: string;
  links: [string, string][];
  primary: HeroButton;
  /** The same Order Now as a yellow pill in the top menu (and the phone menu). */
  navPrimary: boolean;
  secondary: HeroButton;
  /** "Book a table": in the hero, in the top menu, and its text. */
  book: { inHero: boolean; inMenu: boolean; label: string };
  eyebrow: { text: string; color?: string };
  headline: { text: string; color?: string };
  subtitle: { text: string; color?: string };
  navOpen: boolean;
  setNavOpen: (open: boolean) => void;
}

/**
 * The styled name in lines: a piece that starts with a space ("BENNE.KAFFI", " (A Unit of ...)") starts a new line,
 * pieces of one word ("BENNE" + ".KAFFI") stay together.
 */
function nameLines(parts?: RestaurantNamePart[]): RestaurantNamePart[][] {
  const lines: RestaurantNamePart[][] = [];
  for (const part of parts ?? []) {
    if (!part.text.trim()) continue;
    if (!lines.length || /^\s/.test(part.text)) lines.push([]);
    lines[lines.length - 1].push({ ...part, text: part.text.trim() });
  }
  return lines;
}

/**
 * Makes the heading as large as fits its column: no word wider than the column, and no taller than about a third of
 * the screen. Measured again when the window or the name changes, and once the web fonts have loaded.
 */
function useFitText(key: string) {
  const ref = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    const hero = el?.closest<HTMLElement>(".bk-hero");
    if (!el || !hero) return;
    const fit = () => {
      // From the window, not the hero: on phones the hero grows with its words, and measuring it would feed back.
      const screen = Math.max(600, Math.min(window.innerHeight, 960));
      const maxHeight = screen * 0.32;
      let size = Math.min(window.innerWidth * (window.innerWidth <= 600 ? 0.11 : 0.1), screen * 0.15, 140);
      el.style.fontSize = `${size}px`;
      while (size > 20 && (el.scrollWidth > el.clientWidth + 1 || el.offsetHeight > maxHeight)) {
        size *= 0.92;
        el.style.fontSize = `${size}px`;
      }
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(hero);
    document.fonts?.ready.then(fit);
    return () => observer.disconnect();
  }, [key]);
  return ref;
}

// The drawn wordmark is decoration: the heading's own text (hidden) is what search engines and screen readers read.
const BENNE = WORD_BENNE.replace('role="img" aria-label="Benne"', 'aria-hidden="true" focusable="false"');
const KAFFI = WORD_KAFFI.replace('role="img" aria-label="Kaffi"', 'aria-hidden="true" focusable="false"');

/** The green hero: leaves, two plates, a tumbler pouring kaffi between the two halves of the name. */
export function Hero(props: HeroProps) {
  const { name, logo, links, primary, secondary, book, navOpen, setNavOpen } = props;
  // The drawn wordmark only for the plain name "Benne Kaffi"; a name the owner styled is shown as styled.
  const drawn = isBenneKaffi(name) && !props.nameStyle?.some((p) => p.text);
  const fitRef = useFitText(name + JSON.stringify(props.nameStyle ?? []));
  // More links than fit beside the logo: the phone menu button is used at every width.
  const crowded = links.length > 6;
  const close = () => setNavOpen(false);
  const sheetRef = useRef<HTMLElement>(null);

  useEffect(() => {
    if (!navOpen) return;
    sheetRef.current?.querySelector<HTMLElement>("a")?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setNavOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [navOpen, setNavOpen]);

  const color = (c?: string): CSSProperties | undefined => (c ? { color: c } : undefined);

  const lines = (
    <div className="bk-hero__lines">
      {props.eyebrow.text && (
        <p className="bk-hero__eyebrow" style={color(props.eyebrow.color)}>
          {props.eyebrow.text}
        </p>
      )}
      {props.headline.text && (
        <p className="bk-hero__headline" style={color(props.headline.color)}>
          {props.headline.text}
        </p>
      )}
      {props.subtitle.text && (
        <p className="bk-hero__subtitle" style={color(props.subtitle.color)}>
          {props.subtitle.text}
        </p>
      )}
    </div>
  );
  const buttonRow = (
    <div className="bk-hero__cta">
      {primary.show && (
        <SiteLink className="bk-btn bk-btn--gold" href={primary.href}>
          {primary.label}
        </SiteLink>
      )}
      {secondary.show && (
        <SiteLink className="bk-btn bk-btn--line" href={secondary.href}>
          {secondary.label}
        </SiteLink>
      )}
      {book.inHero && (
        <Link className="bk-btn bk-btn--line" to="/book" data-testid="hero-book">
          {book.label}
        </Link>
      )}
    </div>
  );
  // Right of the pour: the eyebrow, headline and subtitle, with the buttons under them.
  const right = (
    <div className="bk-hero__right">
      {lines}
      {buttonRow}
    </div>
  );

  return (
    <header className={`bk-hero${crowded ? " bk-crowded" : ""}`} id="top">
      <div className="bk-hero__glow" aria-hidden="true" />
      <Art svg={LEAF_LEFT} className="bk-hero__leaf bk-hero__leaf--left" />
      <Art svg={LEAF_RIGHT} className="bk-hero__leaf bk-hero__leaf--right" />

      <nav className="bk-nav" aria-label="Main">
        <div className="bk-nav__group">
          <a className="bk-nav__mark" href="#top">
            <img src={logo} alt={`${name} logo`} width={68} height={68} />
          </a>
          {links.map(([href, label]) => (
            <SiteLink key={`${href}-${label}`} className="bk-pill bk-wide" href={href}>
              {label}
            </SiteLink>
          ))}
        </div>
        <div className="bk-nav__group">
          {book.inMenu && (
            <Link className="bk-pill bk-pill--line bk-wide" to="/book" data-testid="nav-book">
              {book.label}
            </Link>
          )}
          {props.navPrimary && (
            <SiteLink className="bk-pill bk-pill--gold bk-wide" href={primary.href}>
              {primary.label}
            </SiteLink>
          )}
        </div>
      </nav>

      <button
        className="bk-burger"
        type="button"
        aria-expanded={navOpen}
        aria-controls="bk-phone-menu"
        aria-label={navOpen ? "Close menu" : "Open menu"}
        onClick={() => setNavOpen(!navOpen)}
      >
        <MenuIcon open={navOpen} />
      </button>
      {navOpen && (
        <nav className="bk-sheet" id="bk-phone-menu" aria-label="Phone menu" ref={sheetRef}>
          {links.map(([href, label]) => (
            <SiteLink key={`${href}-${label}`} className="bk-sheet__link" href={href} onClick={close}>
              {label}
            </SiteLink>
          ))}
          {book.inMenu && (
            <Link className="bk-sheet__link" to="/book" onClick={close}>
              {book.label}
            </Link>
          )}
          {props.navPrimary && (
            <SiteLink className="bk-sheet__link bk-sheet__link--gold" href={primary.href} onClick={close}>
              {primary.label}
            </SiteLink>
          )}
        </nav>
      )}

      {drawn ? (
        <div className="bk-hero__word">
          <h1 className="bk-hero__title">
            <span className="bk-sr">{name}</span>
            <span className="bk-hero__half bk-hero__half--left">
              <Art svg={BENNE} className="bk-hero__mark bk-hero__mark--benne" />
            </span>
            <span className="bk-hero__half">
              <Art svg={KAFFI} className="bk-hero__mark bk-hero__mark--kaffi" />
            </span>
          </h1>
          <div className="bk-hero__sub">
            <div className="bk-hero__spacer" aria-hidden="true" />
            {right}
          </div>
        </div>
      ) : (
        // Any other name (or a styled one) fills the left of the pour, as large as fits there.
        <div className="bk-hero__word bk-hero__word--side">
          <div className="bk-hero__sub">
            <div className="bk-hero__side">
              <h1 className="bk-hero__name" ref={fitRef}>
                {nameLines(props.nameStyle).length ? (
                  nameLines(props.nameStyle).map((line, i) => {
                    // The line takes its largest piece's size, so a smaller line keeps its own line spacing.
                    const big = Math.max(...line.map((part) => part.size || 100));
                    return (
                      <span key={i} className="bk-hero__name-line" style={{ fontSize: `${big / 100}em` }}>
                        {line.map((part, j) => (
                          <span key={j} style={partStyle({ ...part, size: ((part.size || 100) / big) * 100 })}>
                            {part.text}
                          </span>
                        ))}
                      </span>
                    );
                  })
                ) : (
                  <BrandName name={name} parts={null} />
                )}
              </h1>
            </div>
            {right}
          </div>
        </div>
      )}

      <Art svg={PLATE_LEFT} className="bk-hero__plate bk-hero__plate--left" />
      <Art svg={PLATE_RIGHT} className="bk-hero__plate bk-hero__plate--right" />
      <Art svg={VADA} className="bk-hero__snack bk-hero__snack--vada" />
      <Art svg={IDLI} className="bk-hero__snack bk-hero__snack--idli" />
      <Art svg={POUR} className="bk-hero__pour" />
    </header>
  );
}
