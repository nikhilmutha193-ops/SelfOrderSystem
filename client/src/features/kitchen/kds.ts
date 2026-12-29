import { useEffect, useRef, useState } from "react";

import type { KotQueueGroup, Order, OrderItem } from "../../lib/types";

export type Urgency = "new" | "ontime" | "soon" | "late" | "overdue" | "ready";
export type QueueFilter = "all" | "waiting" | "cooking" | "ready" | "unsent";

const COLLAPSE_KEY = "selforder_kot_collapsed";
const LATE_AFTER_MIN = 20;
const SOON_AFTER_MIN = 10;
const OVERDUE_AFTER_MIN = 30;
const OVERDUE_GRACE_MS = 5 * 60_000;
const SOON_WINDOW_MS = 3 * 60_000;

export function isSent(item: OrderItem) {
  return item.kotRound != null;
}

export function itemFilter(item: OrderItem): Exclude<QueueFilter, "all"> {
  if (!isSent(item)) return "unsent";
  if (item.status === "preparing") return "cooking";
  if (item.status === "ready") return "ready";
  return "waiting";
}

export function ticketCounts(items: OrderItem[]) {
  const counts = { total: 0, waiting: 0, cooking: 0, ready: 0, unsent: 0 };
  for (const item of items) {
    counts.total += item.quantity;
    counts[itemFilter(item)] += item.quantity;
  }
  return counts;
}

export function sentAt(items: OrderItem[]): number | null {
  const times = items.map((i) => (i.kotPrintedAt ? new Date(i.kotPrintedAt).getTime() : NaN)).filter(Number.isFinite);
  return times.length ? Math.min(...times) : null;
}

const PRIORITY_ORDER: Record<string, number> = { rush: 0, high: 1, normal: 2 };

/**
 * One ticket per table and token: an order that was sent in several rounds (or paid in several orders) shows
 * each token as its own ticket, so the kitchen works them separately. Dishes not sent yet form their own ticket.
 */
export function splitByToken(groups: KotQueueGroup[]): KotQueueGroup[] {
  const out: KotQueueGroup[] = [];
  for (const group of groups) {
    const byToken = new Map<number | "unsent", OrderItem[]>();
    for (const item of group.items) {
      const key = item.tokenNumber ?? "unsent";
      byToken.set(key, [...(byToken.get(key) ?? []), item]);
    }
    for (const [token, items] of byToken) {
      out.push({
        order: group.order,
        items,
        tokenNumber: token === "unsent" ? null : token,
        key: `${group.order._id}:${token}`,
        steps: group.steps,
        // Each ticket has its own priority; the order's own setting is only the fallback.
        priority: group.order.ticketPriority?.[String(token)] ?? group.order.priority ?? "normal",
      });
    }
  }
  return out.sort((a, b) => {
    const pa = PRIORITY_ORDER[a.priority ?? a.order.priority ?? "normal"] ?? 2;
    const pb = PRIORITY_ORDER[b.priority ?? b.order.priority ?? "normal"] ?? 2;
    if (pa !== pb) return pa - pb;
    return (a.tokenNumber ?? Number.MAX_SAFE_INTEGER) - (b.tokenNumber ?? Number.MAX_SAFE_INTEGER);
  });
}

export const ALL_STEPS = { preparing: true, ready: true, served: true } as const;

/** What the next step is for a waiting or cooking dish, given the steps that are switched on. */
export function nextStep(
  from: "waiting" | "cooking",
  steps: { preparing: boolean; ready: boolean },
): "start" | "ready" | "serve" {
  if (from === "waiting" && steps.preparing) return "start";
  return steps.ready ? "ready" : "serve";
}

export function ticketUrgency(group: KotQueueGroup, now: number): Urgency {
  const sent = sentAt(group.items);
  if (sent == null) return "new";
  if (group.items.every((i) => i.status === "ready")) return "ready";
  const eta = group.order.estimatedReadyAt ? new Date(group.order.estimatedReadyAt).getTime() : NaN;
  if (Number.isFinite(eta)) {
    if (now > eta + OVERDUE_GRACE_MS) return "overdue";
    if (now > eta) return "late";
    if (eta - now <= SOON_WINDOW_MS) return "soon";
    return "ontime";
  }
  const minutes = (now - sent) / 60_000;
  if (minutes >= OVERDUE_AFTER_MIN) return "overdue";
  if (minutes >= LATE_AFTER_MIN) return "late";
  if (minutes >= SOON_AFTER_MIN) return "soon";
  return "ontime";
}

const ITEM_SOON_MS = 2 * 60_000;

/** One dish's own clock against its prep time: running while it waits or cooks, frozen once it is ready. */
export interface ItemClock {
  /** `plain`: no prep time set, so there is nothing to be late for. `done`/`late`: ready within / after its prep time. */
  state: "plain" | "ontime" | "soon" | "overdue" | "done" | "late";
  /** From the KOT print to now, or to the moment it was marked ready. */
  elapsedMs: number;
  /** The dish's prep time; null when none is set. */
  prepMs: number | null;
  /** How far past its prep time it is (0 when it is not). */
  overdueMs: number;
}

export function itemClock(item: OrderItem, now: number): ItemClock | null {
  if (!isSent(item) || !item.kotPrintedAt) return null;
  const start = new Date(item.kotPrintedAt).getTime();
  if (!Number.isFinite(start)) return null;
  const prepMs = item.prepMinutes && item.prepMinutes > 0 ? item.prepMinutes * 60_000 : null;
  const readyAt = item.status === "ready" && item.readyAt ? new Date(item.readyAt).getTime() : NaN;
  const done = Number.isFinite(readyAt);
  const elapsedMs = Math.max(0, (done ? readyAt : now) - start);
  const overdueMs = prepMs != null ? Math.max(0, elapsedMs - prepMs) : 0;
  let state: ItemClock["state"];
  if (prepMs == null) state = done ? "done" : "plain";
  else if (done) state = overdueMs > 0 ? "late" : "done";
  else if (overdueMs > 0) state = "overdue";
  else state = prepMs - elapsedMs <= ITEM_SOON_MS ? "soon" : "ontime";
  return { state, elapsedMs, prepMs, overdueMs };
}

/** "<1 min", "6 min", "1h 05m": whole minutes, for the small per-dish clocks. */
export function formatMinutes(ms: number): string {
  const minutes = Math.floor(Math.max(0, ms) / 60_000);
  if (minutes < 1) return "<1 min";
  if (minutes < 60) return `${minutes} min`;
  return `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, "0")}m`;
}

export function formatElapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  if (hours > 0) return `${hours}h ${String(minutes).padStart(2, "0")}m`;
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

export function orderLabel(order: Order): { kind: string; place: string; detail: string | null } {
  const customer = order.customerName?.trim() || null;
  if (order.orderType === "dine-in") {
    const code = typeof order.tableId === "object" && order.tableId?.code ? order.tableId.code : null;
    return { kind: "Dine-in", place: code ? `Table ${code}` : "Counter", detail: customer };
  }
  if (order.orderType === "takeaway") return { kind: "Takeaway", place: customer ?? "Takeaway", detail: null };
  return { kind: "Delivery", place: customer ?? "Delivery", detail: order.deliveryProvider || null };
}

export function printedRounds(items: OrderItem[]): { round: number; token: number | null }[] {
  const map = new Map<number, number | null>();
  for (const i of items) if (i.kotRound != null && !map.has(i.kotRound)) map.set(i.kotRound, i.tokenNumber);
  return Array.from(map, ([round, token]) => ({ round, token })).sort((a, b) => b.round - a.round);
}

export function loadCollapsed(): Record<string, true> {
  try {
    const raw = localStorage.getItem(COLLAPSE_KEY);
    const ids: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(ids)
      ? Object.fromEntries(ids.filter((id): id is string => typeof id === "string").map((id) => [id, true as const]))
      : {};
  } catch {
    return {};
  }
}

export function saveCollapsed(map: Record<string, true>) {
  try {
    localStorage.setItem(COLLAPSE_KEY, JSON.stringify(Object.keys(map).slice(-200)));
  } catch {
    return;
  }
}

export function useNow(intervalMs: number) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);
  return now;
}

const LAYOUT_KEY = "selforder_kot_columns";
export type BoardLayout = "auto" | "2" | "3" | "4";

/** How many ticket columns the board uses: fit to the screen (auto) or a chosen 2, 3 or 4, remembered per device. */
export function loadBoardLayout(): BoardLayout {
  try {
    const raw = localStorage.getItem(LAYOUT_KEY);
    return raw === "2" || raw === "3" || raw === "4" ? raw : "auto";
  } catch {
    return "auto";
  }
}

export function saveBoardLayout(layout: BoardLayout) {
  try {
    localStorage.setItem(LAYOUT_KEY, layout);
  } catch {
    // Remembering the layout is a convenience only.
  }
}

/** How many columns of at least `minWidth` fit in a width (16 px gaps), from 1 to `max`. */
export function columnsFor(width: number, minWidth: number, max: number) {
  return Math.max(1, Math.min(max, Math.floor((width + 16) / (minWidth + 16))));
}

/** Watches an element's width, so a board can work out how many columns fit. */
export function useColumnCount(minWidth: number, max: number) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return { ref, width, columns: columnsFor(width, minWidth, max) };
}

export function balanceColumns<T>(entries: T[], columns: number, weight: (entry: T) => number): T[][] {
  const out: T[][] = Array.from({ length: columns }, () => []);
  const heights = new Array(columns).fill(0);
  for (const entry of entries) {
    let target = 0;
    for (let c = 1; c < columns; c++) if (heights[c] < heights[target] - 0.5) target = c;
    out[target].push(entry);
    heights[target] += weight(entry);
  }
  return out;
}
