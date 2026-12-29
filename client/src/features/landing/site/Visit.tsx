import { useEffect, useState } from "react";
import { Link } from "react-router-dom";

import type { LandingContent, LandingLink } from "../../../lib/types";
import { Art, SiteLink } from "./Art";
import { MAP_PIN } from "./drawings";
import { hasTimes, hoursLines, openState, type OpeningHours } from "./hours";

export interface Outlet extends OpeningHours {
  city: string;
  area: string;
  address: string;
  /** The map worked out on save (the pasted embed, the map link or the address). */
  mapSrc?: string;
  hours: string;
  mapUrl: string;
  comingSoon: boolean;
}

/** Opening hours as in the design: the days, the times in large type, and a badge that follows the clock. */
function Hours({ outlet, timeZone }: { outlet: Outlet; timeZone: string }) {
  // The badge changes with the time: worked out again every minute while the page is open.
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  if (!hasTimes(outlet)) {
    return outlet.hours ? (
      <>
        <p className="bk-visit__label">Opening hours</p>
        <p className="bk-display bk-visit__hours">{outlet.hours}</p>
      </>
    ) : null;
  }
  const { rows, closed } = hoursLines(outlet);
  const state = outlet.comingSoon ? null : openState(outlet, timeZone, now);
  return (
    <>
      <p className="bk-visit__label">Opening hours</p>
      {rows.map(([days, time]) => (
        <div className="bk-visit__row" key={days}>
          <p className="bk-visit__days">{days}</p>
          <p className="bk-display bk-visit__hours">{time}</p>
        </div>
      ))}
      {closed && <p className="bk-visit__closed">{closed}</p>}
      {state && <p className={`bk-visit__now bk-visit__now--${state.tone}`}>{state.text}</p>}
    </>
  );
}

/** The band that sends guests to order (or wherever the owner points it). */
export function OrderBand({
  title,
  text,
  button,
}: {
  title: string;
  text: string;
  button: { href: string; label: string } | null;
}) {
  return (
    <section className="bk-band" id="partnership" aria-labelledby="bk-band-title">
      <div className="bk-wrap bk-band__inner">
        <div>
          <h2 className="bk-display" id="bk-band-title">
            {title}
          </h2>
          {text && <p>{text}</p>}
        </div>
        {button && (
          <SiteLink className="bk-btn bk-btn--dark" href={button.href}>
            {button.label}
          </SiteLink>
        )}
      </div>
    </section>
  );
}

const directions = (o: Outlet, name: string) =>
  o.mapUrl || `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${name} ${o.address}`)}`;

/** Come and find us (the outlets and a map) and the footer. */
export function VisitFooter({
  showVisit,
  eyebrow,
  title,
  outlets,
  orderCard,
  name,
  logo,
  tagline,
  links,
  contacts,
  socials,
  showOrder,
  footer,
  timeZone,
  buttons = { directions: true, menu: true, order: true },
}: {
  showVisit: boolean;
  eyebrow: string;
  title: string;
  outlets: Outlet[];
  orderCard: { eyebrow: string; title: string; text: string } | null;
  name: string;
  logo: string;
  tagline: string;
  links: [string, string][];
  contacts: LandingLink[];
  socials: LandingLink[];
  showOrder: boolean;
  /** Admin → Landing page → Footer: the columns' switches and headings, Good to know, and the bottom line. */
  footer?: LandingContent["footer"];
  /** The restaurant's timezone, for the Open now badge. */
  timeZone: string;
  /** Admin → Landing page → Buttons: Get directions, See the menu, and Start ordering on the order card. */
  buttons?: { directions: boolean; menu: boolean; order: boolean };
}) {
  const col = (c: { show: boolean; title: string } | undefined, fallback: string) => ({
    show: c?.show !== false,
    title: c?.title || fallback,
  });
  const explore = col(footer?.explore, "Explore");
  const contact = col(footer?.contact, "Talk to us");
  const social = col(footer?.social, "Follow us");
  const order = col(footer?.order, "Order");
  const info = col(footer?.info, "Good to know");
  const infoLines = (footer?.info?.lines ?? []).filter((l) => l.label || l.value);
  // The first outlet with a map: the one worked out on save, else (outlets saved before) from its address.
  const mapped = outlets.find((o) => !o.comingSoon && (o.mapSrc || o.address));
  const mapSrc = mapped
    ? mapped.mapSrc || `https://maps.google.com/maps?q=${encodeURIComponent(`${name} ${mapped.address}`)}&output=embed`
    : "";
  return (
    <footer className="bk-visit" id="visit">
      <span id="locations" className="bk-anchor" aria-hidden="true" />
      <span id="footer" className="bk-anchor" aria-hidden="true" />
      <div className="bk-wrap">
        {showVisit && (
          <>
            {eyebrow && <p className="bk-eyebrow bk-eyebrow--gold">{eyebrow}</p>}
            <h2 className="bk-display bk-visit__title">{title}</h2>
            <div className="bk-visit__main">
              <div className="bk-map">
                {mapped ? (
                  <iframe
                    title={`Map: ${[name, mapped.address].filter(Boolean).join(", ")}`}
                    src={mapSrc}
                    loading="lazy"
                    referrerPolicy="no-referrer-when-downgrade"
                  />
                ) : (
                  <>
                    <div className="bk-map__grid" aria-hidden="true" />
                    <Art svg={MAP_PIN} className="bk-map__pin" />
                  </>
                )}
              </div>
              <div className="bk-visit__places">
                {outlets.map((o, i) => (
                  <div className="bk-visit__place" key={i}>
                    <h3 className="bk-display">
                      {[o.area, o.city].filter(Boolean).join(", ") || "Address"}
                      {o.comingSoon && <span className="bk-badge bk-badge--gold">Coming soon</span>}
                    </h3>
                    {o.address && <address>{o.address}</address>}
                    <Hours outlet={o} timeZone={timeZone} />
                    {!o.comingSoon && (o.address || o.mapUrl) && (buttons.directions || (i === 0 && buttons.menu)) && (
                      <div className="bk-visit__buttons">
                        {buttons.directions && (
                          <a className="bk-btn bk-btn--gold" href={directions(o, name)} target="_blank" rel="noopener">
                            Get directions
                          </a>
                        )}
                        {i === 0 && buttons.menu && (
                          <a className="bk-btn bk-btn--line" href="#menu">
                            See the menu
                          </a>
                        )}
                      </div>
                    )}
                  </div>
                ))}
                {orderCard && (
                  <div className="bk-visit__order">
                    {orderCard.eyebrow && <p className="bk-eyebrow">{orderCard.eyebrow}</p>}
                    <h3 className="bk-display">{orderCard.title}</h3>
                    {orderCard.text && <p>{orderCard.text}</p>}
                    {showOrder && buttons.order && (
                      <Link className="bk-btn bk-btn--dark" to="/order">
                        Start ordering
                      </Link>
                    )}
                  </div>
                )}
              </div>
            </div>
          </>
        )}

        <div className={`bk-foot${showVisit ? "" : " bk-foot--alone"}`}>
          {(footer?.showLogo !== false || tagline) && (
            <div>
              {footer?.showLogo !== false && (
                <a href="#top">
                  <img className="bk-foot__logo" src={logo} alt={`${name} logo`} width={132} height={132} />
                </a>
              )}
              {tagline && <p className="bk-foot__tagline">{tagline}</p>}
            </div>
          )}
          {explore.show && links.length > 0 && (
            <nav aria-label="Footer">
              <h3 className="bk-display">{explore.title}</h3>
              <div className="bk-foot__links">
                {links.map(([href, label]) => (
                  <SiteLink key={`${href}-${label}`} className="bk-foot__link" href={href}>
                    {label}
                  </SiteLink>
                ))}
              </div>
            </nav>
          )}
          {contact.show && (contacts.length > 0 || outlets[0]?.address) && (
            <div>
              <h3 className="bk-display">{contact.title}</h3>
              {contacts.length > 0 ? (
                <ul className="bk-foot__list">
                  {contacts.map((c, i) => (
                    <li key={i}>
                      <a className="bk-foot__link" href={c.url}>
                        {c.label}
                      </a>
                    </li>
                  ))}
                </ul>
              ) : (
                <address className="bk-foot__tagline">{outlets[0].address}</address>
              )}
            </div>
          )}
          {info.show && infoLines.length > 0 && (
            <div>
              <h3 className="bk-display">{info.title}</h3>
              <dl className="bk-foot__info">
                {infoLines.map((l, i) => (
                  <div key={i}>
                    {l.label && <dt>{l.label}:</dt>}
                    <dd>{l.value}</dd>
                  </div>
                ))}
              </dl>
            </div>
          )}
          {socials.length > 0 ? (
            social.show && (
            <div>
              <h3 className="bk-display">{social.title}</h3>
              <ul className="bk-foot__list">
                {socials.map((s, i) => (
                  <li key={i}>
                    <a className="bk-foot__link" href={s.url} target="_blank" rel="noopener">
                      {s.label}
                    </a>
                  </li>
                ))}
              </ul>
            </div>
            )
          ) : showOrder && order.show ? (
            <div>
              <h3 className="bk-display">{order.title}</h3>
              <ul className="bk-foot__list">
                <li>
                  <Link className="bk-foot__link" to="/order">
                    Start your order
                  </Link>
                </li>
              </ul>
            </div>
          ) : null}
        </div>
        <div className="bk-foot__bottom">
          <span>{footer?.copyright || `© ${new Date().getFullYear()} ${name}. All rights reserved.`}</span>
          {footer?.fssai && <span>FSSAI licence: {footer.fssai}</span>}
          {footer?.gstin && <span>GSTIN: {footer.gstin}</span>}
        </div>
      </div>
    </footer>
  );
}
