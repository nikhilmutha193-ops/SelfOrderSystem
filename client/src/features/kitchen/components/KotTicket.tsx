import {
  Armchair,
  Check,
  ChevronDown,
  Clock,
  Flame,
  HandPlatter,
  Printer,
  Send,
  ShoppingBag,
  Siren,
  Truck,
  X,
  type LucideIcon,
} from "lucide-react";
import { Fragment, useState } from "react";

import { SERVE_WHEN_LABEL, type KotQueueGroup, type OrderItem, type OrderPriority } from "../../../lib/types";
import { Button, IconButton } from "../../../shared/ui/ui";
import {
  ALL_STEPS,
  formatElapsed,
  formatMinutes,
  itemClock,
  itemFilter,
  type ItemClock,
  nextStep,
  orderLabel,
  printedRounds,
  sentAt,
  ticketCounts,
  ticketUrgency,
  useNow,
  type QueueFilter,
  type Urgency,
} from "../kds";

const URGENCY: Record<Urgency, { stripe: string; pill: string; label: string; ring: string; card: string }> = {
  new: {
    stripe: "bg-[repeating-linear-gradient(90deg,var(--color-slate-300)_0_8px,transparent_8px_14px)]",
    pill: "bg-slate-100 text-slate-600",
    label: "Not sent",
    ring: "",
    card: "border-slate-200 bg-white",
  },
  ontime: {
    stripe: "bg-green-500",
    pill: "bg-green-100 text-green-800",
    label: "On time",
    ring: "",
    card: "border-green-300 bg-green-50/60",
  },
  soon: {
    stripe: "bg-yellow-400",
    pill: "bg-yellow-100 text-yellow-900",
    label: "Due soon",
    ring: "",
    card: "border-yellow-300 bg-yellow-50/70",
  },
  late: {
    stripe: "bg-orange-500",
    pill: "bg-orange-500 text-white",
    label: "Late",
    ring: "ring-2 ring-orange-200",
    card: "border-orange-400 bg-orange-50/70",
  },
  overdue: {
    stripe: "bg-red-600",
    pill: "bg-red-600 text-white animate-pulse",
    label: "Overdue",
    ring: "ring-2 ring-red-300",
    card: "border-red-500 bg-red-50/70",
  },
  ready: {
    stripe: "bg-green-600",
    pill: "bg-green-600 text-white",
    label: "Ready",
    ring: "ring-2 ring-green-200",
    card: "border-green-500 bg-green-100/60",
  },
};

const PRIORITY_STYLE: Record<OrderPriority, { badge: string; label: string } | null> = {
  normal: null,
  high: { badge: "bg-violet-100 text-violet-700", label: "High" },
  rush: { badge: "bg-red-600 text-white animate-pulse", label: "RUSH" },
};

const ITEM_STATE: Record<
  ReturnType<typeof itemFilter>,
  { border: string; text: string; label: string; row: string }
> = {
  unsent: { border: "border-l-slate-300", text: "text-slate-500", label: "Not sent", row: "" },
  waiting: { border: "border-l-amber-400", text: "text-amber-700", label: "Waiting", row: "" },
  cooking: { border: "border-l-sky-500", text: "text-sky-700", label: "Cooking", row: "bg-sky-50/40" },
  ready: { border: "border-l-emerald-500", text: "text-emerald-700", label: "Ready", row: "bg-emerald-50/70" },
};

const KIND_ICON: Record<string, LucideIcon> = { "Dine-in": Armchair, Takeaway: ShoppingBag, Delivery: Truck };

function Timer({ since, urgency }: { since: number | null; urgency: Urgency }) {
  const now = useNow(1000);
  const style = URGENCY[urgency];
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-bold tabular-nums ${style.pill}`}
      title={style.label}
    >
      <Clock size={13} aria-hidden="true" />
      {since == null ? style.label : formatElapsed(now - since)}
    </span>
  );
}

const CLOCK_STYLE: Record<ItemClock["state"], string> = {
  plain: "bg-slate-100 text-slate-600",
  ontime: "bg-emerald-100 text-emerald-800",
  soon: "bg-amber-100 text-amber-800",
  overdue: "bg-red-600 text-white",
  done: "bg-emerald-100 text-emerald-800",
  late: "bg-orange-100 text-orange-800",
};

/** A dish's own time: how long it has waited or cooked against its prep time, and how far over it is. */
function ItemClockChip({ clock }: { clock: ItemClock }) {
  const text =
    clock.state === "overdue"
      ? `Overdue ${formatMinutes(clock.overdueMs)}`
      : clock.state === "done" || clock.state === "late"
        ? `Took ${formatMinutes(clock.elapsedMs)}${clock.state === "late" ? ` (+${Math.max(1, Math.floor(clock.overdueMs / 60_000))}m)` : ""}`
        : formatMinutes(clock.elapsedMs);
  return (
    <>
      <span
        className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold whitespace-nowrap tabular-nums ${CLOCK_STYLE[clock.state]} ${
          clock.state === "overdue" ? "animate-pulse" : ""
        }`}
        title={
          clock.prepMs != null
            ? "Time since the KOT was printed, against this dish's prep time"
            : "Time since the KOT was printed"
        }
      >
        <Clock size={11} aria-hidden="true" />
        {text}
      </span>
      {clock.prepMs != null && (
        <span className="text-[11px] font-medium whitespace-nowrap text-slate-500">prep {formatMinutes(clock.prepMs)}</span>
      )}
    </>
  );
}

/** One printed KOT of the ticket (its round and token), for reprinting the whole of it. */
interface ReprintRound {
  round: number;
  token: number | null;
  /** Plates on it that are still in play (cancelled dishes left out). */
  count: number;
}

/** The list under the ticket header for picking which printed KOT to print again (shown when the ticket has several). */
function ReprintList({ rounds, onReprint }: { rounds: ReprintRound[]; onReprint: (round: number) => void }) {
  return (
    <div className="flex flex-col gap-1.5 border-t border-slate-100 bg-slate-50/70 px-3 py-2">
      <p className="text-[11px] font-semibold tracking-wide text-slate-400 uppercase">Reprint KOT · same token</p>
      {rounds.map((r) => (
        <button
          key={r.round}
          type="button"
          onClick={() => onReprint(r.round)}
          className="flex min-h-[44px] w-full items-center gap-2.5 rounded-lg border border-slate-200 bg-white px-3 text-left text-sm font-semibold text-slate-800 hover:bg-slate-100"
        >
          <Printer size={16} className="text-slate-500" aria-hidden="true" />
          <span>
            {r.token != null ? `Token ${r.token}` : `Round ${r.round}`}
            {r.token != null && <span className="ml-1.5 font-medium text-slate-400">Round {r.round}</span>}
          </span>
          <span className="ml-auto text-xs font-medium text-slate-500">
            {r.count} item{r.count === 1 ? "" : "s"}
          </span>
        </button>
      ))}
    </div>
  );
}

const BULK = {
  start: { label: "Start all", single: "Start", icon: Flame, variant: "secondary" },
  ready: { label: "All ready", single: "Ready", icon: Check, variant: "success" },
  serve: { label: "Serve all", single: "Serve", icon: HandPlatter, variant: "primary" },
} as const;

export interface TicketActions {
  /** `quantity` is how many plates of the line (default: all of them). */
  start: (item: OrderItem, quantity?: number) => Promise<unknown>;
  ready: (item: OrderItem, quantity?: number) => Promise<unknown>;
  serve: (item: OrderItem, quantity?: number) => Promise<unknown>;
  cancel: (item: OrderItem, quantity?: number) => void;
  cancelOrder: (order: KotQueueGroup["order"]) => void;
  /** Cancels only this ticket's dishes, for a table that has other tokens on the same order. */
  cancelToken: (group: KotQueueGroup) => void;
  bulk: (kind: "start" | "ready" | "serve", items: OrderItem[]) => Promise<unknown>;
  send: (orderId: string) => Promise<unknown> | void;
  /** Prints the KOT of a round again; with `itemId`, only that dish of it. */
  reprint: (orderId: string, round: number, itemId?: string) => void;
  /** `token` makes it this ticket's priority only; the order's other tickets keep theirs. */
  setPriority: (orderId: string, priority: OrderPriority, token?: number | null) => Promise<unknown>;
}

export function KotTicket({
  group,
  filter,
  collapsed,
  onToggle,
  canCancel,
  sharesOrder,
  actions,
}: {
  group: KotQueueGroup;
  filter: QueueFilter;
  collapsed: boolean;
  onToggle: () => void;
  canCancel: boolean;
  /** Other tickets belong to the same order, so cancelling must not take them with it. */
  sharesOrder: boolean;
  actions: TicketActions;
}) {
  const now = useNow(15_000);
  const [busy, setBusy] = useState<string | null>(null);
  const [reprintOpen, setReprintOpen] = useState(false);
  const { order, items, tokenNumber } = group;
  const urgency = ticketUrgency(group, now);
  const style = URGENCY[urgency];
  const counts = ticketCounts(items);
  // Plates whose own prep time has run out, for the collapsed summary.
  const overdueCount = items.reduce((sum, i) => sum + (itemClock(i, now)?.state === "overdue" ? i.quantity : 0), 0);
  const since = sentAt(items);
  const rounds = printedRounds(items).map((r) => ({
    ...r,
    count: items
      .filter((i) => i.kotRound === r.round && i.status !== "cancelled")
      .reduce((sum, i) => sum + i.quantity, 0),
  }));
  const several = rounds.length > 1;
  const reprintLabel = several
    ? "Reprint KOT — pick which one"
    : rounds[0]?.token != null
      ? `Reprint KOT · Token ${rounds[0].token}`
      : "Reprint KOT";
  const label = orderLabel(order);
  const KindIcon = KIND_ICON[label.kind] ?? Armchair;
  const visible = filter === "all" ? items : items.filter((i) => itemFilter(i) === filter);
  const hiddenCount = items.length - visible.length;
  // A table can have several tokens (a new round, or a new paid order): list each token's dishes together.
  const allTokens = [...new Set(items.map((i) => i.tokenNumber).filter((n): n is number => n != null))].sort(
    (a, b) => a - b,
  );
  const byToken = [...visible].sort(
    (a, b) => (a.tokenNumber ?? Number.MAX_SAFE_INTEGER) - (b.tokenNumber ?? Number.MAX_SAFE_INTEGER),
  );
  // A line of 2× Dosa shows as two plates, each with its own buttons, so plates are served one by one.
  const plates = byToken.flatMap((item) =>
    Array.from({ length: Math.max(1, item.quantity) }, (_, k) => ({ item, k, many: item.quantity > 1 })),
  );
  const panelId = `kot-ticket-${group.key ?? order._id}`;
  const fresh = since != null && now - since < 2 * 60_000;
  const priority = (group.priority ?? order.priority ?? "normal") as OrderPriority;
  const priorityStyle = PRIORITY_STYLE[priority];
  const NEXT_PRIORITY: Record<OrderPriority, OrderPriority> = { normal: "high", high: "rush", rush: "normal" };

  async function act(key: string, fn: () => Promise<unknown> | void) {
    setBusy(key);
    try {
      await fn();
    } finally {
      setBusy(null);
    }
  }

  const steps = group.steps ?? ALL_STEPS;
  const waitingItems = items.filter((i) => itemFilter(i) === "waiting");
  const cookingItems = items.filter((i) => itemFilter(i) === "cooking");
  const readyItems = items.filter((i) => itemFilter(i) === "ready");

  return (
    <article
      aria-label={`${tokenNumber != null ? `Token ${tokenNumber}, ` : ""}${label.place}`}
      className={`flex max-h-[78vh] min-h-0 flex-col overflow-hidden rounded-xl border shadow-card ${
        collapsed ? "self-start" : ""
      } ${style.card} ${
        priority === "rush" ? "ring-2 ring-red-500" : priority === "high" ? "ring-2 ring-violet-400" : style.ring
      }`}
    >
      <div className={`h-1.5 ${style.stripe}`} aria-hidden="true" />
      <div className="flex items-start gap-2 py-2 pr-2 pl-2">
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={!collapsed}
          aria-controls={panelId}
          className="flex min-w-0 flex-1 items-start gap-3 rounded-lg p-1.5 text-left transition-colors hover:bg-slate-50"
        >
          {tokenNumber != null ? (
            <span className="flex h-14 w-14 shrink-0 flex-col items-center justify-center rounded-xl bg-slate-900 leading-none text-white">
              <span className="text-[9px] font-semibold tracking-widest text-slate-400">TOKEN</span>
              <span className="mt-1 text-2xl font-bold tabular-nums">{tokenNumber}</span>
            </span>
          ) : (
            <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-xl border-2 border-dashed border-slate-300 text-[11px] font-bold tracking-wide text-slate-400">
              NEW
            </span>
          )}
          <span className="min-w-0 flex-1 pt-0.5">
            <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="text-base font-bold text-slate-900">{label.place}</span>
              {allTokens.length > 1 &&
                allTokens.map((n) => (
                  <span
                    key={n}
                    className="rounded-md bg-slate-900 px-1.5 py-0.5 text-[10px] font-bold tracking-wide text-white tabular-nums"
                  >
                    T{n}
                  </span>
                ))}
              {fresh && (
                <span className="rounded-md bg-orange-100 px-1.5 py-0.5 text-[10px] font-bold tracking-wide text-orange-700">
                  NEW
                </span>
              )}
              {priorityStyle && (
                <span className={`rounded-md px-2.5 py-1 text-sm leading-none font-extrabold tracking-wide ${priorityStyle.badge}`}>
                  {priorityStyle.label}
                </span>
              )}
            </span>
            <span className="mt-0.5 flex items-center gap-1.5 text-xs text-slate-500">
              <KindIcon size={13} aria-hidden="true" />
              <span className="truncate">
                {label.kind}
                {label.detail ? ` · ${label.detail}` : ""}
              </span>
            </span>
            {collapsed && (
              <span className="mt-2 block">
                <span className="flex h-1.5 overflow-hidden rounded-full bg-slate-100" aria-hidden="true">
                  {counts.ready > 0 && (
                    <span className="bg-emerald-500" style={{ width: `${(counts.ready / counts.total) * 100}%` }} />
                  )}
                  {counts.cooking > 0 && (
                    <span className="bg-sky-500" style={{ width: `${(counts.cooking / counts.total) * 100}%` }} />
                  )}
                  {counts.waiting > 0 && (
                    <span className="bg-amber-400" style={{ width: `${(counts.waiting / counts.total) * 100}%` }} />
                  )}
                </span>
                <span className="mt-1 block text-xs font-medium text-slate-600">
                  {[
                    `${counts.total} item${counts.total === 1 ? "" : "s"}`,
                    counts.ready && `${counts.ready} ready`,
                    counts.cooking && `${counts.cooking} cooking`,
                    counts.waiting && `${counts.waiting} waiting`,
                    counts.unsent && `${counts.unsent} not sent`,
                    overdueCount > 0 && `${overdueCount} overdue`,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              </span>
            )}
          </span>
          <span className="sr-only">{collapsed ? "Show items" : "Hide items"}</span>
        </button>
        <div className="flex shrink-0 flex-col items-end gap-1 pt-1.5">
          <Timer since={since} urgency={urgency} />
          <div className="flex items-center">
            {/* Reprint KOT: the same size as the priority button. One printed KOT prints again on a tap; with several
                it opens a list under the header to pick which one. */}
            {rounds.length > 0 && (
              <button
                type="button"
                aria-label={reprintLabel}
                title={reprintLabel}
                aria-expanded={several ? reprintOpen : undefined}
                className={`mr-1 flex h-10 w-10 items-center justify-center rounded-lg border-2 transition-colors ${
                  reprintOpen
                    ? "border-slate-700 bg-slate-800 text-white"
                    : "border-slate-300 bg-white text-slate-600 hover:bg-slate-50"
                }`}
                onClick={() => (several ? setReprintOpen((v) => !v) : actions.reprint(order._id, rounds[0].round))}
              >
                <Printer size={22} aria-hidden="true" />
              </button>
            )}
            {/* A big icon button, easy to hit: its colour shows the priority; tap to cycle Normal, High, Rush. */}
            <button
              type="button"
              aria-label={`Priority: ${priority} — tap to change`}
              title={`Priority: ${priority} — tap to change`}
              className={`mr-1 flex h-10 w-10 items-center justify-center rounded-lg border-2 transition-colors disabled:opacity-50 ${
                priority === "rush"
                  ? "border-red-600 bg-red-600 text-white"
                  : priority === "high"
                    ? "border-violet-500 bg-violet-100 text-violet-700"
                    : "border-slate-300 bg-white text-slate-600 hover:bg-slate-50"
              }`}
              disabled={busy === "priority"}
              onClick={() => act("priority", () => actions.setPriority(order._id, NEXT_PRIORITY[priority], tokenNumber))}
            >
              <Siren size={22} aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={onToggle}
              aria-label={collapsed ? "Show items" : "Hide items"}
              title={collapsed ? "Show items" : "Hide items"}
              className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700 sm:h-8 sm:w-8"
            >
              <ChevronDown
                size={18}
                className={`transition-transform duration-200 ${collapsed ? "" : "rotate-180"}`}
                aria-hidden="true"
              />
            </button>
          </div>
        </div>
      </div>

      {several && reprintOpen && (
        <ReprintList
          rounds={rounds}
          onReprint={(round) => {
            setReprintOpen(false);
            actions.reprint(order._id, round);
          }}
        />
      )}

      <div id={panelId} hidden={collapsed} className={collapsed ? "hidden" : "flex min-h-0 flex-1 flex-col"}>
        <ul className="min-h-0 flex-1 overflow-y-auto border-t border-slate-100">
          {plates.map(({ item, k, many }, index) => {
            const plate = many ? 1 : undefined;
            const plateKey = `${item._id}-${k}`;
            const newToken =
              allTokens.length > 1 && (index === 0 || plates[index - 1].item.tokenNumber !== item.tokenNumber);
            const state = itemFilter(item);
            const look = ITEM_STATE[state];
            const extras = [...(item.modifiers?.map((m) => m.label) ?? []), item.note].filter(Boolean).join(", ");
            const clock = itemClock(item, now);
            return (
              <Fragment key={plateKey}>
              {newToken && (
                <li className="flex items-center gap-2 border-b border-slate-100 bg-slate-50 px-3 py-1.5 text-[11px] font-bold tracking-wide text-slate-600 uppercase">
                  {item.tokenNumber != null ? `Token ${item.tokenNumber}` : "Not sent yet"}
                  {item.kotRound != null && <span className="font-medium text-slate-400">Round {item.kotRound}</span>}
                </li>
              )}
              <li
                className={`flex flex-wrap items-start gap-x-3 gap-y-1.5 border-b border-l-4 border-b-slate-100 py-2.5 pr-3 pl-3 last:border-b-0 ${look.border} ${look.row}`}
              >
                <span className="w-8 shrink-0 pt-0.5 text-lg leading-none font-bold text-slate-900 tabular-nums">
                  1×
                </span>
                <div className="min-w-0 flex-1">
                  <p className="leading-snug font-semibold text-slate-900">
                    {item.foodName}
                    {item.isJain && (
                      <span className="ml-1.5 rounded bg-emerald-100 px-1.5 py-0.5 align-middle text-[10px] font-bold text-emerald-800">
                        JAIN
                      </span>
                    )}
                    {item.serveWhen && (
                      <span className="ml-1.5 rounded bg-amber-100 px-1.5 py-0.5 align-middle text-[10px] font-bold uppercase text-amber-800">
                        {SERVE_WHEN_LABEL[item.serveWhen]}
                      </span>
                    )}
                    {item.isPacked && (
                      <span className="ml-1.5 rounded bg-sky-100 px-1.5 py-0.5 align-middle text-[10px] font-bold text-sky-800">
                        PACK
                      </span>
                    )}
                  </p>
                  {extras && <p className="mt-0.5 text-sm leading-snug font-medium text-orange-700">↳ {extras}</p>}
                  {(item.components ?? []).length > 0 && (
                    <ul className="mt-1 flex flex-col gap-0.5 border-l-2 border-slate-200 pl-2 text-sm text-slate-700">
                      {item.components!.map((part) => (
                        <li key={part.name}>
                          <span className="font-semibold tabular-nums">{part.quantity}×</span> {part.name}
                        </li>
                      ))}
                    </ul>
                  )}
                  <p className={`mt-1 text-[11px] font-bold tracking-wide uppercase ${look.text}`}>{look.label}</p>
                </div>
                <div className="flex shrink-0 items-center gap-1 self-center">
                  {(state === "waiting" || state === "cooking") &&
                    (() => {
                      const step = nextStep(state, steps);
                      const look = BULK[step];
                      return (
                        <Button
                          size="sm"
                          variant={look.variant}
                          icon={look.icon}
                          loading={busy === `${step}-${plateKey}`}
                          onClick={() =>
                            act(`${step}-${plateKey}`, () =>
                              actions[step === "start" ? "start" : step === "ready" ? "ready" : "serve"](item, plate),
                            )
                          }
                        >
                          {look.single}
                        </Button>
                      );
                    })()}
                  {state === "ready" && (
                    <Button
                      size="sm"
                      icon={HandPlatter}
                      loading={busy === `serve-${plateKey}`}
                      onClick={() => act(`serve-${plateKey}`, () => actions.serve(item, plate))}
                    >
                      Serve
                    </Button>
                  )}
                  {item.kotRound != null && item.status !== "cancelled" && (
                    <IconButton
                      size="sm"
                      icon={Printer}
                      variant="outline"
                      label={`Print KOT for ${item.quantity > 1 ? `${item.quantity} × ` : ""}${item.foodName} only`}
                      onClick={() => actions.reprint(order._id, item.kotRound as number, item._id)}
                    />
                  )}
                  {canCancel && (
                    <IconButton
                      size="sm"
                      icon={X}
                      label={`Cancel ${item.foodName}`}
                      className="!text-red-600 hover:!bg-red-50"
                      onClick={() => actions.cancel(item, plate)}
                    />
                  )}
                </div>
                {/* The dish's time, how late it is and its prep time: one line of its own under the whole row, as wide
                    as the ticket, so they stay together on a phone too. */}
                {clock && (
                  <div className="flex basis-full flex-wrap items-center gap-x-2 gap-y-1 pl-11">
                    <ItemClockChip clock={clock} />
                  </div>
                )}
              </li>
              </Fragment>
            );
          })}
        </ul>
        {canCancel && (
          <div className="flex justify-end border-t border-slate-100 px-3 py-2">
            <Button
              size="sm"
              variant="secondary"
              className="!text-red-600"
              onClick={() =>
                sharesOrder && order.status !== "closed" ? actions.cancelToken(group) : actions.cancelOrder(order)
              }
            >
              {order.status === "closed"
                ? "Refund order"
                : sharesOrder
                  ? tokenNumber != null
                    ? `Cancel token ${tokenNumber}`
                    : "Cancel unsent dishes"
                  : "Cancel order"}
            </Button>
          </div>
        )}
        {hiddenCount > 0 && (
          <p className="border-t border-slate-100 px-4 py-2 text-xs text-slate-500">
            {hiddenCount} more item{hiddenCount === 1 ? "" : "s"} hidden by the filter
          </p>
        )}

        {(counts.unsent > 0 || waitingItems.length > 0 || cookingItems.length > 0 || readyItems.length > 0) && (
          <div className="flex flex-wrap gap-2 border-t border-slate-100 bg-slate-50/80 px-3 py-2.5">
            {counts.unsent > 0 && (
              <Button
                size="sm"
                icon={Send}
                className="flex-1"
                loading={busy === "send"}
                onClick={() => act("send", () => actions.send(order._id))}
              >
                Send to kitchen
              </Button>
            )}
            {waitingItems.length > 0 && (
              <Button
                size="sm"
                variant={BULK[nextStep("waiting", steps)].variant}
                icon={BULK[nextStep("waiting", steps)].icon}
                className="flex-1"
                loading={busy === `bulk-${nextStep("waiting", steps)}`}
                onClick={() =>
                  act(`bulk-${nextStep("waiting", steps)}`, () => actions.bulk(nextStep("waiting", steps), waitingItems))
                }
              >
                {BULK[nextStep("waiting", steps)].label}
              </Button>
            )}
            {cookingItems.length > 0 && (
              <Button
                size="sm"
                variant={BULK[nextStep("cooking", steps)].variant}
                icon={BULK[nextStep("cooking", steps)].icon}
                className="flex-1"
                loading={busy === `bulk-${nextStep("cooking", steps)}`}
                onClick={() =>
                  act(`bulk-${nextStep("cooking", steps)}`, () => actions.bulk(nextStep("cooking", steps), cookingItems))
                }
              >
                {BULK[nextStep("cooking", steps)].label}
              </Button>
            )}
            {readyItems.length > 0 && (
              <Button
                size="sm"
                icon={HandPlatter}
                className="flex-1"
                loading={busy === "bulk-serve"}
                onClick={() => act("bulk-serve", () => actions.bulk("serve", readyItems))}
              >
                Serve ready ({readyItems.reduce((n, i) => n + i.quantity, 0)})
              </Button>
            )}
          </div>
        )}
      </div>
    </article>
  );
}
