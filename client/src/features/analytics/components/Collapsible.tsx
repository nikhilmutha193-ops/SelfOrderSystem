import { ChevronDown, ChevronsDownUp, ChevronsUpDown, type LucideIcon } from "lucide-react";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type HTMLAttributes, type ReactNode } from "react";

import { Button, Card } from "../../../shared/ui/ui";

/** Which Analytics sections are folded on this device (their ids), so a reload or a later visit keeps them. */
const STORAGE_KEY = "selforder_analytics_collapsed_v1";

function readStored(): Set<string> {
  try {
    const list = JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]");
    return new Set(Array.isArray(list) ? list.filter((x): x is string => typeof x === "string") : []);
  } catch {
    return new Set();
  }
}

interface CollapseState {
  collapsed: Set<string>;
  toggle: (id: string) => void;
  setMany: (ids: string[], fold: boolean) => void;
  /** The sections on screen now, for Collapse all / Expand all. */
  register: (id: string) => () => void;
  shown: string[];
}

const CollapseContext = createContext<CollapseState | null>(null);

/** Holds the folded sections of the Analytics page (both views share one list; each section has its own id). */
export function CollapseProvider({ children }: { children: ReactNode }) {
  const [collapsed, setCollapsed] = useState<Set<string>>(readStored);
  const [shown, setShown] = useState<string[]>([]);

  const save = useCallback((next: Set<string>) => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify([...next]));
    } catch {
      // A full or blocked storage only means it is not remembered.
    }
    return next;
  }, []);

  const toggle = useCallback(
    (id: string) =>
      setCollapsed((prev) => {
        const next = new Set(prev);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return save(next);
      }),
    [save]
  );

  const setMany = useCallback(
    (ids: string[], fold: boolean) =>
      setCollapsed((prev) => {
        const next = new Set(prev);
        for (const id of ids) {
          if (fold) next.add(id);
          else next.delete(id);
        }
        return save(next);
      }),
    [save]
  );

  const register = useCallback((id: string) => {
    setShown((prev) => (prev.includes(id) ? prev : [...prev, id]));
    return () => setShown((prev) => prev.filter((x) => x !== id));
  }, []);

  const value = useMemo(() => ({ collapsed, toggle, setMany, register, shown }), [collapsed, toggle, setMany, register, shown]);
  return <CollapseContext.Provider value={value}>{children}</CollapseContext.Provider>;
}

function useCollapse() {
  const ctx = useContext(CollapseContext);
  if (!ctx) throw new Error("Analytics sections need a CollapseProvider");
  return ctx;
}

/** Collapse all / Expand all for the sections on screen: folds them all, or opens them all once all are folded. */
export function CollapseAllButton() {
  const { collapsed, setMany, shown } = useCollapse();
  if (shown.length < 2) return null;
  const allFolded = shown.every((id) => collapsed.has(id));
  return (
    <Button
      size="sm"
      variant="secondary"
      icon={allFolded ? ChevronsUpDown : ChevronsDownUp}
      onClick={() => setMany(shown, !allFolded)}
      data-testid="collapse-all"
    >
      {allFolded ? "Expand all" : "Collapse all"}
    </Button>
  );
}

/**
 * A section of the Analytics page that can be folded to its title line (with a short `summary` while folded).
 * `actions` (the Excel button...) stay usable while folded. The content is only hidden, so a search typed in it is
 * kept. `bare` draws no card around it, for content that is already cards (the figures at the top).
 */
export function Section({
  id,
  title,
  description,
  icon: Icon,
  summary,
  actions,
  bare = false,
  padding,
  className = "",
  children,
  ...rest
}: {
  id: string;
  title: ReactNode;
  description?: ReactNode;
  icon?: LucideIcon;
  summary?: ReactNode;
  actions?: ReactNode;
  bare?: boolean;
  padding?: "none" | "sm" | "md";
  className?: string;
  children: ReactNode;
} & Omit<HTMLAttributes<HTMLDivElement>, "title">) {
  const { collapsed, toggle, register } = useCollapse();
  useEffect(() => register(id), [id, register]);
  const folded = collapsed.has(id);
  const bodyId = `section-${id}`;

  const header = (
    <div className={`flex flex-wrap items-start justify-between gap-x-3 gap-y-2 ${folded ? "" : "mb-3"}`}>
      <button
        type="button"
        className="group flex min-w-0 flex-1 items-start gap-3 rounded-md text-left"
        onClick={() => toggle(id)}
        aria-expanded={!folded}
        aria-controls={bodyId}
        data-testid={`section-toggle-${id}`}
      >
        {Icon && (
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-orange-50 text-orange-600">
            <Icon size={18} aria-hidden="true" />
          </span>
        )}
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-2">
            <span className="text-base font-semibold text-slate-900">{title}</span>
            <ChevronDown
              size={18}
              className={`shrink-0 text-slate-400 transition-transform group-hover:text-slate-600 ${folded ? "-rotate-90" : ""}`}
              aria-hidden="true"
            />
            <span className="sr-only">{folded ? "Show" : "Hide"}</span>
          </span>
          {folded
            ? summary && <span className="mt-0.5 block truncate text-sm text-slate-500">{summary}</span>
            : description && <span className="mt-0.5 block text-sm text-slate-500">{description}</span>}
        </span>
      </button>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );

  const body = (
    <div id={bodyId} hidden={folded}>
      {children}
    </div>
  );

  if (bare) {
    return (
      <section className={`relative ${className}`} data-collapsed={folded || undefined} {...rest}>
        {header}
        {body}
      </section>
    );
  }
  return (
    <Card padding={padding} className={`relative ${className}`} data-collapsed={folded || undefined} {...rest}>
      {header}
      {body}
    </Card>
  );
}
