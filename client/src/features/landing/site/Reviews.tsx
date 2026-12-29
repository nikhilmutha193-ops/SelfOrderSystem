import { useEffect, useRef, useState } from "react";

import { ArrowIcon, Plate, StarIcon } from "./Art";

export interface Testimonial {
  key: string;
  rating: number;
  text: string;
  name: string;
  google: boolean;
}

const LOOKS = [
  { bg: "#ffe9a6", art: "#d-dosa" },
  { bg: "#dcebc0", art: "#d-kaffi" },
  { bg: "#ffd9a8", art: "#d-idli" },
];

function Quote({ review, index }: { review: Testimonial; index: number }) {
  const [open, setOpen] = useState(false);
  const long = review.text.length > 220;
  const look = LOOKS[index % LOOKS.length];
  return (
    <figure className="bk-quote" style={{ background: look.bg }}>
      <p className="bk-quote__stars" aria-label={`${review.rating} out of 5`}>
        {Array.from({ length: Math.max(0, Math.min(5, review.rating)) }, (_, i) => (
          <StarIcon key={i} size={20} color="#a92f17" />
        ))}
      </p>
      {review.text && (
        <blockquote className={`bk-quote__text${long && !open ? " bk-quote__text--cut" : ""}`}>
          “{review.text}”
        </blockquote>
      )}
      {long && (
        <button type="button" className="bk-quote__more" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? "Show less" : "Read more"}
        </button>
      )}
      <figcaption>
        <Plate art={look.art} size={52} />
        <span>
          {review.name}
          {review.google && <small>Google review</small>}
        </span>
      </figcaption>
    </figure>
  );
}

/** What guests say: their own feedback and Google's, in one row with previous and next buttons. */
export function Reviews({
  eyebrow,
  title,
  lead,
  reviews,
  showArrows = true,
}: {
  eyebrow: string;
  title: string;
  lead: string;
  reviews: Testimonial[];
  /** Admin → Landing page → Buttons: the previous / next arrows (guests can still swipe or scroll). */
  showArrows?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [edge, setEdge] = useState({ start: true, end: true });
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
  }, [reviews.length]);
  const go = (direction: 1 | -1) => ref.current?.scrollBy({ left: direction * ref.current.clientWidth, behavior: "smooth" });

  return (
    <section className="bk-guests" id="reviews" aria-labelledby="bk-reviews-title">
      <div className="bk-wrap">
        <div className="bk-guests__head">
          <div>
            {eyebrow && <p className="bk-eyebrow">{eyebrow}</p>}
            <h2 className="bk-display" id="bk-reviews-title">
              {title}
            </h2>
            {lead && <p className="bk-guests__lead">{lead}</p>}
          </div>
          {showArrows && !(edge.start && edge.end) && (
            <div className="bk-guests__arrows">
              <button type="button" aria-label="Previous reviews" disabled={edge.start} onClick={() => go(-1)}>
                <ArrowIcon back />
              </button>
              <button type="button" aria-label="Next reviews" disabled={edge.end} onClick={() => go(1)}>
                <ArrowIcon />
              </button>
            </div>
          )}
        </div>
        <div className="bk-guests__row" ref={ref} onScroll={update} tabIndex={0} role="region" aria-label="Guest reviews">
          {reviews.map((r, i) => (
            <Quote key={r.key} review={r} index={i} />
          ))}
        </div>
      </div>
    </section>
  );
}
