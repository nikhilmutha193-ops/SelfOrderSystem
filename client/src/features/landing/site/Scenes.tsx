import { useEffect, useRef, useState } from "react";

import type { LandingContent } from "../../../lib/types";
import { Art, SiteLink } from "./Art";
import {
  DIYA_LEFT,
  DIYA_RIGHT,
  JAIPUR,
  KAFFI_FILTER,
  TABLE_NARROW,
  TABLE_WIDE,
} from "./drawings";

type Scenes = NonNullable<LandingContent["scenes"]>;

const PAINTING = "/landing/govind-dev-ji.jpg";
const PAINTING_ALT =
  "Painting of Shri Govind Dev Ji playing the flute, with Radha beside him";

const still = () =>
  typeof window !== "undefined" &&
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** The city drawn: the temple at the back, Hawa Mahal and the Patrika Gate in front; the painting opens larger. */
export function JaipurScene({ scene }: { scene: Scenes["jaipur"] }) {
  const [open, setOpen] = useState(false);
  const closeRef = useRef<HTMLButtonElement>(null);
  const openerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const opener = openerRef.current;
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    document.body.classList.add("no-scroll");
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.classList.remove("no-scroll");
      opener?.focus();
    };
  }, [open]);

  return (
    <section
      className="bk-jaipur"
      id="jaipur"
      aria-labelledby="bk-jaipur-title"
    >
      <div className="bk-jaipur__head">
        <h2 className="bk-display bk-scene-title" id="bk-jaipur-title">
          {scene.title}
        </h2>
        {scene.text && <p className="bk-scene-text">{scene.text}</p>}
      </div>
      <div className="bk-jaipur__art">
        <Art svg={JAIPUR} />
        <button
          ref={openerRef}
          type="button"
          className="bk-jaipur__painting"
          aria-label="View the painting of Shri Govind Dev Ji larger"
          onClick={() => setOpen(true)}
        >
          <img src={PAINTING} alt={PAINTING_ALT} loading="lazy" />
        </button>
      </div>
      {scene.places.length > 0 && (
        <div className="bk-jaipur__caps">
          <div
            className="bk-jaipur__capgrid"
            style={{
              gridTemplateColumns: `repeat(${scene.places.length}, minmax(0, 1fr))`,
            }}
          >
            {scene.places.map((place, i) => (
              <div key={i}>
                {place.title && <h3 className="bk-display">{place.title}</h3>}
                {place.text && <p>{place.text}</p>}
              </div>
            ))}
          </div>
        </div>
      )}
      {open && (
        <div
          className="bk-darshan"
          role="dialog"
          aria-modal="true"
          aria-label="Shri Govind Dev Ji"
        >
          <img src={PAINTING} alt={PAINTING_ALT} />
          <div className="bk-darshan__row">
            <Art svg={DIYA_LEFT} className="bk-darshan__diya" />
            <button
              ref={closeRef}
              type="button"
              className="bk-btn bk-btn--gold"
              onClick={() => setOpen(false)}
            >
              Close
            </button>
            <Art svg={DIYA_RIGHT} className="bk-darshan__diya" />
          </div>
        </div>
      )}
    </section>
  );
}

/** A round table laid with a kolam; the plates are served one by one when the table comes into view. */
export function TiffinScene({
  scene,
  href,
  showButton = true,
}: {
  scene: Scenes["tiffin"];
  href: string;
  /** Admin → Landing page → Buttons: the Choose your plates button. */
  showButton?: boolean;
}) {
  const ref = useRef<HTMLElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el || !window.IntersectionObserver) return;
    const serve = () => {
      if (still()) return;
      el.querySelectorAll<SVGGElement>(".bk-table__art [data-serve]").forEach(
        (g) => {
          if (!g.getClientRects().length) return;
          g.animate(
            [
              { transform: "translateY(-420px)", opacity: 0 },
              { transform: "translateY(0)", opacity: 1, offset: 0.7 },
              { transform: "translateY(-14px)", offset: 0.85 },
              { transform: "translateY(0)" },
            ],
            {
              duration: 850,
              delay: Number(g.dataset.serve) * 230,
              easing: "ease-in",
              fill: "backwards",
            },
          );
        },
      );
    };
    const seen = new IntersectionObserver(
      (entries) => entries.forEach((e) => e.isIntersecting && serve()),
      { threshold: 0.3 },
    );
    seen.observe(el);
    return () => seen.disconnect();
  }, []);

  return (
    <section
      className="bk-tiffin"
      id="tiffin"
      ref={ref}
      aria-labelledby="bk-tiffin-title"
    >
      <div className="bk-tiffin__head">
        <h2 className="bk-display bk-scene-title" id="bk-tiffin-title">
          {scene.title}
        </h2>
        {scene.text && <p className="bk-scene-text">{scene.text}</p>}
        {showButton && scene.buttonLabel && (
          <SiteLink className="bk-btn bk-btn--dark" href={href}>
            {scene.buttonLabel}
          </SiteLink>
        )}
      </div>
      <Art svg={TABLE_WIDE} className="bk-tiffin__wide" />
      <Art svg={TABLE_NARROW} className="bk-tiffin__narrow" />
    </section>
  );
}

/** The brass filter dripping, with the three steps of a cup of filter kaffi. */
export function KaffiScene({ scene }: { scene: Scenes["kaffi"] }) {
  return (
    <section className="bk-kaffi" id="kaffi" aria-labelledby="bk-kaffi-title">
      <div className="bk-wrap bk-split">
        <Art svg={KAFFI_FILTER} className="bk-kaffi__pic bk-split__pic" />
        <div className="bk-kaffi__body">
          <h2 className="bk-display" id="bk-kaffi-title">
            {scene.title}
          </h2>
          {scene.text && <p className="bk-kaffi__text">{scene.text}</p>}
          {scene.steps.length > 0 && (
            <ol
              className="bk-kaffi__steps"
              style={{
                gridTemplateColumns: `repeat(${scene.steps.length}, minmax(0, 1fr))`,
              }}
            >
              {scene.steps.map((step, i) => (
                <li key={i}>
                  <strong>{step.title}</strong>
                  {step.text}
                </li>
              ))}
            </ol>
          )}
        </div>
      </div>
    </section>
  );
}
