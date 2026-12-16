import { X } from "lucide-react";
import { useRef, useState, type KeyboardEvent } from "react";
import { Link } from "react-router-dom";

import { buttonClass } from "../../../shared/ui/styles";

export interface ChartDetail {
  label: string;
  value: string;
  /** Colours the value: green for good news, red for bad. */
  tone?: "good" | "bad";
}

export interface ChartBar {
  /** The short label under the bar. */
  label: string;
  /** The bar's height. */
  value: number;
  /** The heading of the tooltip and the details panel ("Mon, 14 Dec 2026", "7 PM – 8 PM"). */
  title: string;
  badge?: string;
  /** Most important first: the first few are also in the hover tooltip, all of them in the panel opened by a click. */
  details: ChartDetail[];
  /** A shortcut shown in the details panel. */
  link?: { to: string; label: string };
}

const TOOLTIP_ROWS = 4;
const PLOT_HEIGHT = 150;

const toneClass = (tone?: ChartDetail["tone"]) =>
  tone === "good" ? "text-green-600" : tone === "bad" ? "text-red-600" : "text-slate-900";

/**
 * A bar chart whose bars say more when asked: pointing at one (mouse) or moving to it (arrow keys) shows a tooltip with
 * the main figures, and a click or tap pins a panel under the chart with every figure and a shortcut. Mount it with a
 * `key` that changes with the period so a pinned bar does not outlive its data. The bars share the card's width, so
 * the chart never pushes the page sideways: a long series (24 hours, 30 or 90 days) gets thinner bars and a label only
 * every few bars.
 */
export function DetailBarChart({
  data,
  color = "var(--color-orange-500)",
  valueFormat,
  ariaLabel,
}: {
  data: ChartBar[];
  color?: string;
  valueFormat?: (n: number) => string;
  ariaLabel: string;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const [focusIndex, setFocusIndex] = useState(0);
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);

  const max = Math.max(1, ...data.map((d) => d.value));
  const dense = data.length > 31;
  const labelEvery = data.length > 12 ? Math.ceil(data.length / 8) : 1;
  const format = (n: number) => (valueFormat ? valueFormat(n) : String(n));
  const shown = hover !== null ? data[hover] : null;
  const pinned = selected !== null ? data[selected] : null;

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    const last = data.length - 1;
    const from = Math.max(0, buttons.current.findIndex((b) => b === document.activeElement));
    let to = -1;
    if (e.key === "ArrowRight" || e.key === "ArrowUp") to = Math.min(last, from + 1);
    else if (e.key === "ArrowLeft" || e.key === "ArrowDown") to = Math.max(0, from - 1);
    else if (e.key === "Home") to = 0;
    else if (e.key === "End") to = last;
    else if (e.key === "Escape" && selected !== null) {
      setSelected(null);
      e.stopPropagation();
      return;
    }
    if (to < 0) return;
    e.preventDefault();
    buttons.current[to]?.focus();
  }

  // The tooltip sits beside the bar, on the side with more room, so it never hides the bar it describes.
  const tooltipSide =
    hover === null
      ? undefined
      : hover < data.length / 2
        ? { left: `calc(${((hover + 1) / data.length) * 100}% + 8px)` }
        : { right: `calc(${((data.length - hover) / data.length) * 100}% + 8px)` };

  return (
    <div className="min-w-0">
      <div className="relative">
        {shown && (
          <div
            role="presentation"
            style={tooltipSide}
            className="pointer-events-none absolute top-0 z-20 w-52 rounded-lg border border-slate-200 bg-white p-2.5 text-xs shadow-pop"
          >
            <p className="flex items-center justify-between gap-2 font-semibold text-slate-900">
              <span className="min-w-0 truncate">{shown.title}</span>
              {shown.badge && (
                <span className="shrink-0 rounded-full bg-orange-100 px-1.5 py-0.5 text-[10px] font-semibold text-orange-700">
                  {shown.badge}
                </span>
              )}
            </p>
            <dl className="mt-1.5 flex flex-col gap-1">
              {shown.details.slice(0, TOOLTIP_ROWS).map((d) => (
                <div key={d.label} className="flex items-baseline justify-between gap-2">
                  <dt className="text-slate-500">{d.label}</dt>
                  <dd className={`font-medium tabular-nums ${toneClass(d.tone)}`}>{d.value}</dd>
                </div>
              ))}
            </dl>
            <p className="mt-1.5 text-[10px] text-slate-400">Click for all the details</p>
          </div>
        )}

        <div
          role="group"
          aria-label={ariaLabel}
          onKeyDown={onKeyDown}
          className={`flex items-end ${dense ? "gap-px" : "gap-1"}`}
          style={{ height: PLOT_HEIGHT }}
        >
          {data.map((d, i) => {
            const active = hover === i || selected === i;
            return (
              <button
                key={i}
                type="button"
                ref={(el) => {
                  buttons.current[i] = el;
                }}
                aria-pressed={selected === i}
                aria-label={`${d.title}: ${format(d.value)}. Show details`}
                tabIndex={i === focusIndex ? 0 : -1}
                onClick={() => setSelected((current) => (current === i ? null : i))}
                onPointerEnter={(e) => {
                  if (e.pointerType === "mouse") setHover(i);
                }}
                onPointerLeave={() => setHover((h) => (h === i ? null : h))}
                onFocus={(e) => {
                  setFocusIndex(i);
                  if (e.currentTarget.matches(":focus-visible")) setHover(i);
                }}
                onBlur={() => setHover((h) => (h === i ? null : h))}
                className={`flex h-full min-w-0 flex-1 cursor-pointer items-end rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-orange-500 ${
                  active ? "bg-slate-100" : "hover:bg-slate-50"
                }`}
              >
                <span
                  className="block w-full rounded-t-sm transition-opacity"
                  style={{
                    height: `${(d.value / max) * 100}%`,
                    minHeight: d.value > 0 ? 2 : 0,
                    background: color,
                    opacity: selected !== null && selected !== i ? 0.45 : 1,
                  }}
                />
              </button>
            );
          })}
        </div>
      </div>

      <div className={`mt-1 flex ${dense ? "gap-px" : "gap-1"}`} aria-hidden="true">
        {data.map((d, i) => (
          <div key={i} className="relative h-4 min-w-0 flex-1">
            {i % labelEvery === 0 && (
              <span className="absolute left-1/2 -translate-x-1/2 whitespace-nowrap text-[10px] text-slate-400 tabular-nums">
                {d.label}
              </span>
            )}
          </div>
        ))}
      </div>

      {pinned ? (
        <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50 p-3" role="region" aria-label={`Details for ${pinned.title}`}>
          <div className="flex items-start justify-between gap-2">
            <p className="flex min-w-0 flex-wrap items-center gap-2 text-sm font-semibold text-slate-900">
              {pinned.title}
              {pinned.badge && (
                <span className="rounded-full bg-orange-100 px-2 py-0.5 text-[11px] font-semibold text-orange-700">
                  {pinned.badge}
                </span>
              )}
            </p>
            <button
              type="button"
              aria-label="Close details"
              onClick={() => setSelected(null)}
              className="-mt-1 -mr-1 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-200 hover:text-slate-800"
            >
              <X size={16} aria-hidden="true" />
            </button>
          </div>
          <dl className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
            {pinned.details.map((d) => (
              <div key={d.label} className="min-w-0 rounded-md bg-white px-2.5 py-2 shadow-card">
                <dt className="truncate text-[11px] text-slate-500">{d.label}</dt>
                <dd className={`truncate text-sm font-semibold tabular-nums ${toneClass(d.tone)}`}>{d.value}</dd>
              </div>
            ))}
          </dl>
          {pinned.link && (
            <Link to={pinned.link.to} className={`${buttonClass("secondary", "sm")} mt-3`}>
              {pinned.link.label}
            </Link>
          )}
        </div>
      ) : (
        <p className="mt-2 text-xs text-slate-400">Point at a bar, or tap it, to see the details.</p>
      )}
    </div>
  );
}
