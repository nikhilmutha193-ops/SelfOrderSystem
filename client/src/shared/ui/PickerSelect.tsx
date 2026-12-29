import { ChevronDown } from "lucide-react";
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { FIELD } from "./styles";

export interface PickerOption {
  value: string;
  /** Shown in the field once picked. */
  label: string;
  /** Shown on the button in the picker, when shorter than the label (Jan for January). */
  short?: string;
}

const GAP = 8;

/**
 * A pick-one field for a short list that the browser's own drop-down would show too tall (31 days, 12 months): the
 * options sit in a small grid that opens under the field (above it when there is no room), at most 60% of the
 * screen high, and scrolls beyond that. Tap, Enter or the arrow keys pick; Esc, a tap outside or scrolling closes it.
 * The empty option (the placeholder) is offered as "Clear" once something is picked.
 */
export function PickerSelect({
  value,
  onChange,
  options,
  placeholder,
  label,
  columns = 4,
  className = "",
}: {
  value: string;
  onChange: (value: string) => void;
  options: PickerOption[];
  placeholder: string;
  /** Accessible name, e.g. "Day". */
  label: string;
  /** Columns of the grid. */
  columns?: number;
  className?: string;
}) {
  const id = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ left: number; top?: number; bottom?: number; width: number } | null>(null);
  const selected = options.find((o) => o.value === value);

  const close = useCallback((refocus = true) => {
    setOpen(false);
    if (refocus) triggerRef.current?.focus({ preventScroll: true });
  }, []);

  // Works out where the grid goes from the field's place on screen: under it, or above it when below is too tight.
  const place = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const popHeight = popRef.current?.offsetHeight ?? 0;
    const popWidth = Math.max(rect.width, popRef.current?.offsetWidth ?? 0);
    const left = Math.min(Math.max(GAP, rect.left), Math.max(GAP, window.innerWidth - popWidth - GAP));
    const roomBelow = window.innerHeight - rect.bottom - GAP;
    const roomAbove = rect.top - GAP;
    const above = popHeight > roomBelow && roomAbove > roomBelow;
    setPos(
      above
        ? { left, bottom: window.innerHeight - rect.top + 4, width: rect.width }
        : { left, top: rect.bottom + 4, width: rect.width },
    );
  }, []);

  useLayoutEffect(() => {
    if (open) place();
  }, [open, place]);

  useEffect(() => {
    if (!open) return;
    // Focus the picked option (or the first) without scrolling the page behind.
    const buttons = popRef.current?.querySelectorAll<HTMLButtonElement>("button[data-option]");
    const target = popRef.current?.querySelector<HTMLButtonElement>("button[data-selected='true']") ?? buttons?.[0];
    target?.focus({ preventScroll: true });

    function onPointerDown(e: PointerEvent) {
      const t = e.target as Node;
      if (popRef.current?.contains(t) || triggerRef.current?.contains(t)) return;
      close(false);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        // Closes only the picker, not the dialog it sits in.
        e.stopPropagation();
        e.preventDefault();
        close();
      }
    }
    function onScroll(e: Event) {
      if (popRef.current?.contains(e.target as Node)) return;
      close(false);
    }
    document.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", place);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", place);
    };
  }, [open, close, place]);

  function onGridKey(e: React.KeyboardEvent) {
    const buttons = [...(popRef.current?.querySelectorAll<HTMLButtonElement>("button[data-option]") ?? [])];
    const i = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (i < 0) return;
    const step: Record<string, number> = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: columns, ArrowUp: -columns };
    if (e.key in step) {
      e.preventDefault();
      buttons[Math.min(buttons.length - 1, Math.max(0, i + step[e.key]))]?.focus({ preventScroll: true });
    } else if (e.key === "Home") {
      e.preventDefault();
      buttons[0]?.focus({ preventScroll: true });
    } else if (e.key === "End") {
      e.preventDefault();
      buttons[buttons.length - 1]?.focus({ preventScroll: true });
    }
  }

  function pick(next: string) {
    onChange(next);
    close();
  }

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen((v) => !v)}
        className={`${FIELD} flex items-center justify-between gap-2 text-left ${className}`}
      >
        <span className={`truncate ${selected ? "" : "text-slate-400"}`}>{selected ? selected.label : placeholder}</span>
        <ChevronDown size={16} className="shrink-0 text-slate-500" aria-hidden="true" />
      </button>
      {open &&
        createPortal(
          <div
            ref={popRef}
            id={id}
            role="listbox"
            aria-label={label}
            onKeyDown={onGridKey}
            style={{
              position: "fixed",
              left: pos?.left ?? 0,
              top: pos?.top,
              bottom: pos?.bottom,
              minWidth: pos?.width,
              // Hidden for the one frame before it is placed, so it never flashes in the wrong spot.
              visibility: pos ? "visible" : "hidden",
            }}
            className="ui-scrollbar z-[70] max-h-[min(20rem,60dvh)] max-w-[calc(100vw-1rem)] overflow-y-auto rounded-xl border border-slate-200 bg-white p-2 shadow-pop"
          >
            <div className="grid gap-1" style={{ gridTemplateColumns: `repeat(${columns}, minmax(2.75rem, 1fr))` }}>
              {options.map((o) => {
                const active = o.value === value;
                return (
                  <button
                    key={o.value}
                    type="button"
                    role="option"
                    aria-selected={active}
                    data-option
                    data-selected={active}
                    onClick={() => pick(o.value)}
                    className={`flex min-h-10 items-center justify-center rounded-lg px-2 text-sm font-medium tabular-nums touch-manipulation focus:outline-none focus-visible:ring-2 focus-visible:ring-orange-500 ${
                      active ? "bg-orange-600 text-white" : "text-slate-700 hover:bg-slate-100"
                    }`}
                  >
                    {o.short ?? o.label}
                  </button>
                );
              })}
            </div>
            {selected && (
              <button
                type="button"
                onClick={() => pick("")}
                className="mt-1 flex min-h-10 w-full items-center justify-center rounded-lg text-sm font-medium text-slate-500 hover:bg-slate-100"
              >
                Clear
              </button>
            )}
          </div>,
          document.body,
        )}
    </>
  );
}
