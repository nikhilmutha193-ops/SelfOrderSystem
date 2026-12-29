import { ChefHat, ChevronsDownUp, ChevronsUpDown, SearchX } from "lucide-react";
import { useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";

import {
  ITEM_CANCEL_REASON_LABELS,
  type ItemCancelReason,
  type KotQueueGroup,
  type OrderItem,
} from "../../../lib/types";
import { extractErrorMessage } from "../../../shared/api/client";
import { confirmDialog } from "../../../shared/ui/confirm";
import { usePageTour, type TourStep } from "../../../shared/ui/PageTour";
import ReasonDialog from "../../../shared/ui/ReasonDialog";
import { CancelQuantity } from "../../orders/components/CancelQuantity";
import { Alert, Card, EmptyState, ErrorText, IconButton, Tabs } from "../../../shared/ui/ui";
import { useCancelOrder, useCancelOrderItem } from "../../orders/queries";
import { RefundDialog } from "../../refunds/components/RefundDialog";
import { useMyStation, usePrintingStatus } from "../../printing/queries";
import { kitchenApi, openPdfInTab } from "../api";
import {
  columnsFor,
  loadBoardLayout,
  saveBoardLayout,
  type BoardLayout,
  itemFilter,
  loadCollapsed,
  saveCollapsed,
  splitByToken,
  ticketCounts,
  useColumnCount,
  type QueueFilter,
} from "../kds";
import { useKotQueue, useMarkReady, usePrintKot, useServeItem, useSetPriority, useStartPreparing } from "../queries";
import { KotTicket, type TicketActions } from "./KotTicket";

const CANCEL_OPTIONS = (Object.keys(ITEM_CANCEL_REASON_LABELS) as ItemCancelReason[]).map((value) => ({
  value,
  label: ITEM_CANCEL_REASON_LABELS[value],
}));

const NO_GROUPS: KotQueueGroup[] = [];

const FILTER_EMPTY: Record<QueueFilter, string> = {
  all: "",
  waiting: "No tickets are waiting to be started.",
  cooking: "Nothing is cooking right now.",
  ready: "No dishes are waiting to be served.",
  unsent: "Every order has been sent to the kitchen.",
};

export default function KotQueueView({ canCancel }: { canCancel: boolean }) {
  const [searchParams] = useSearchParams();
  const tableId = searchParams.get("tableId") || undefined;
  const myStation = useMyStation();
  const printing = usePrintingStatus();
  const usePrinters = printing.data?.printersConfigured ?? false;
  const stations = myStation.data?.stations ?? [];
  const [chosenStation, setChosenStation] = useState<string | null>(null);
  const stationId = (chosenStation ?? myStation.data?.stationId ?? "") || undefined;
  const queue = useKotQueue(tableId, stationId);
  // One ticket per table and token, so a table with two tokens shows two tickets.
  const groups = useMemo(() => splitByToken(queue.data ?? NO_GROUPS), [queue.data]);
  const [filter, setFilter] = useState<QueueFilter>("all");
  const [notice, setNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState<OrderItem | null>(null);
  // How many plates of the line to cancel (a line of 3 can lose 1 or 2).
  const [cancelQty, setCancelQty] = useState(1);
  // A paid order can't have items cancelled: the money goes back through a refund instead.
  const [refunding, setRefunding] = useState<KotQueueGroup["order"] | null>(null);
  const [collapsed, setCollapsed] = useState<Record<string, true>>(loadCollapsed);
  const { ref: boardRef, width: boardWidth, columns: fitColumns } = useColumnCount(330, 5);
  const [layout, setLayout] = useState<BoardLayout>(loadBoardLayout);
  // A chosen 2×, 3× or 4× is lowered only when the screen is too narrow to keep a ticket readable (about 250 px).
  const columns = layout === "auto" ? fitColumns : Math.min(Number(layout), columnsFor(boardWidth, 250, 4));
  const error = actionError ?? (queue.error ? extractErrorMessage(queue.error) : null);

  const startPreparingItem = useStartPreparing();
  const markItemReady = useMarkReady();
  const serveItem = useServeItem();
  const cancelItem = useCancelOrderItem();
  const cancelWholeOrder = useCancelOrder();
  const [cancellingOrder, setCancellingOrder] = useState<KotQueueGroup["order"] | null>(null);
  const [cancellingToken, setCancellingToken] = useState<KotQueueGroup | null>(null);
  const printTicket = usePrintKot();
  const setPriority = useSetPriority();

  function updateCollapsed(next: Record<string, true>) {
    setCollapsed(next);
    saveCollapsed(next);
  }

  function toggleTicket(orderId: string) {
    const next = { ...collapsed };
    if (next[orderId]) delete next[orderId];
    else next[orderId] = true;
    updateCollapsed(next);
  }

  async function run(action: () => Promise<unknown>) {
    setActionError(null);
    setNotice(null);
    try {
      await action();
    } catch (err) {
      setActionError(extractErrorMessage(err));
    }
  }

  async function cancelLine(item: OrderItem, quantity?: number) {
    const paidOrder = groups.find((g) => g.order._id === item.orderId)?.order;
    if (paidOrder?.status === "closed") {
      setRefunding(paidOrder);
      return;
    }
    if (item.kotRound != null) {
      setCancelQty(quantity ?? item.quantity);
      setCancelling(item);
      return;
    }
    if (
      !(await confirmDialog({
        title: `Remove ${item.foodName} ×${item.quantity}?`,
        message: "It hasn't been sent to the kitchen, so it is simply taken off the order.",
        confirmLabel: "Remove item",
        cancelLabel: "Keep item",
      }))
    )
      return;
    run(() => cancelItem.mutateAsync({ itemId: item._id }));
  }

  function printKot(orderId: string) {
    if (usePrinters) {
      return run(async () => {
        const result = await printTicket.mutateAsync(orderId);
        setNotice(result.round ? `KOT T${result.tokenNumber} sent to the kitchen printers` : (result.message ?? null));
      });
    }
    const pdfTab = window.open("", "_blank");
    return run(async () => {
      try {
        const result = await printTicket.mutateAsync(orderId);
        if (!result.round) {
          pdfTab?.close();
          return;
        }
        await openPdfInTab(pdfTab, () => kitchenApi.kotPdf(orderId, result.round!));
      } catch (err) {
        pdfTab?.close();
        throw err;
      }
    });
  }

  function reprintKot(orderId: string, round: number, itemId?: string) {
    if (usePrinters) {
      return run(async () => {
        await kitchenApi.reprintKot(orderId, round, itemId);
        setNotice(itemId ? "Dish reprint sent to the kitchen printers" : "Reprint sent to the kitchen printers");
      });
    }
    const pdfTab = window.open("", "_blank");
    return run(() => openPdfInTab(pdfTab, () => kitchenApi.kotPdf(orderId, round, itemId)));
  }

  const actions: TicketActions = {
    start: (item, quantity) => run(() => startPreparingItem.mutateAsync({ itemId: item._id, quantity })),
    ready: (item, quantity) => run(() => markItemReady.mutateAsync({ itemId: item._id, quantity })),
    serve: (item, quantity) => run(() => serveItem.mutateAsync({ itemId: item._id, quantity })),
    cancel: (item, quantity) => void cancelLine(item, quantity),
    // A paid order can only go back through a refund; an unpaid one is simply cancelled.
    cancelOrder: (order) => (order.status === "closed" ? setRefunding(order) : setCancellingOrder(order)),
    cancelToken: (group) => setCancellingToken(group),
    bulk: (kind, items) =>
      run(async () => {
        const mutate =
          kind === "start"
            ? startPreparingItem.mutateAsync
            : kind === "ready"
              ? markItemReady.mutateAsync
              : serveItem.mutateAsync;
        for (const item of items) await mutate(item._id);
      }),
    send: (orderId) => printKot(orderId),
    reprint: (orderId, round, itemId) => void reprintKot(orderId, round, itemId),
    setPriority: (orderId, priority, token) => run(() => setPriority.mutateAsync({ orderId, priority, token })),
  };

  const totals = { waiting: 0, cooking: 0, ready: 0, unsent: 0 };
  for (const group of groups) {
    const c = ticketCounts(group.items);
    totals.waiting += c.waiting;
    totals.cooking += c.cooking;
    totals.ready += c.ready;
    totals.unsent += c.unsent;
  }

  const allCollapsed = groups.length > 0 && groups.every((g) => collapsed[g.key ?? g.order._id]);
  const shown = filter === "all" ? groups : groups.filter((g) => g.items.some((i) => itemFilter(i) === filter));

  // A step switched off in Settings has no tab of its own (unless a dish is still sitting in it).
  const steps = groups.find((g) => g.steps)?.steps;
  const filterItems: { value: QueueFilter; label: string; count?: number }[] = [
    { value: "all", label: "All tickets", count: groups.length },
    { value: "waiting", label: "Waiting", count: totals.waiting },
    ...(steps?.preparing === false && totals.cooking === 0 && filter !== "cooking"
      ? []
      : [{ value: "cooking" as const, label: "Cooking", count: totals.cooking }]),
    ...((steps?.ready === false || steps?.served === false) && totals.ready === 0 && filter !== "ready"
      ? []
      : [{ value: "ready" as const, label: "Ready", count: totals.ready }]),
  ];
  if (totals.unsent > 0 || filter === "unsent") {
    filterItems.push({ value: "unsent", label: "Not sent", count: totals.unsent });
  }

  const updated = queue.dataUpdatedAt
    ? new Date(queue.dataUpdatedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })
    : null;

  const tourSteps: TourStep[] = useMemo(
    () => [
      ...(stations.length > 0
        ? [
            {
              target: "kot-stations",
              title: "Filter by station",
              description: "Show tickets for one kitchen station only, or all of them.",
            },
          ]
        : []),
      {
        target: "kot-grid",
        title: "Tickets",
        description:
          "Each card is one order's kitchen ticket. Move an item from Start → Ready → Served as it cooks, reprint a whole KOT or just one dish of it, or cancel an item. Collapse-all/expand-all is above, or click a ticket's header to toggle it on its own.",
      },
    ],
    [stations.length]
  );
  usePageTour(tourSteps);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-2 shadow-card sm:p-3 lg:flex-row lg:items-center">
        <Tabs className="min-w-0 lg:flex-1" value={filter} onChange={setFilter} items={filterItems} />
        <div className="flex items-center justify-between gap-2 px-1 lg:justify-end">
          <span className="inline-flex items-center gap-2 text-xs font-medium text-slate-500" aria-live="polite">
            <span className="relative flex h-2.5 w-2.5" aria-hidden="true">
              {!queue.error && (
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-60" />
              )}
              <span
                className={`relative inline-flex h-2.5 w-2.5 rounded-full ${queue.error ? "bg-red-500" : "bg-emerald-500"}`}
              />
            </span>
            {queue.error ? "Offline" : "Live"}
            {updated && <span className="hidden text-slate-400 sm:inline">· {updated}</span>}
          </span>
          <div
            className="flex items-center gap-0.5 rounded-lg border border-slate-200 bg-slate-50 p-0.5"
            role="group"
            aria-label="Tickets across the screen"
          >
            {(["auto", "2", "3", "4"] as const).map((value) => (
              <button
                key={value}
                type="button"
                aria-pressed={layout === value}
                title={value === "auto" ? "Fit to the screen" : `${value} tickets across`}
                className={`h-8 min-w-8 rounded-md px-2 text-xs font-bold ${
                  layout === value ? "bg-white text-slate-900 shadow-sm" : "text-slate-500 hover:text-slate-800"
                }`}
                onClick={() => {
                  setLayout(value);
                  saveBoardLayout(value);
                }}
              >
                {value === "auto" ? "Fit" : `${value}×`}
              </button>
            ))}
          </div>
          {groups.length > 1 && (
            <div className="border-l border-slate-200 pl-2">
              {/* One button: collapses every ticket, or opens them all once they are all collapsed. */}
              <IconButton
                size="sm"
                icon={allCollapsed ? ChevronsUpDown : ChevronsDownUp}
                label={allCollapsed ? "Expand all tickets" : "Collapse all tickets"}
                onClick={() => {
                  const next = { ...collapsed };
                  for (const g of groups) {
                    if (allCollapsed) delete next[g.key ?? g.order._id];
                    else next[g.key ?? g.order._id] = true;
                  }
                  updateCollapsed(next);
                }}
              />
            </div>
          )}
        </div>
      </div>

      {stations.length > 0 && (
        <div data-tour="kot-stations">
          <Tabs
            size="sm"
            value={stationId ?? "all"}
            onChange={(v) => setChosenStation(v === "all" ? "" : v)}
            items={[{ value: "all", label: "All stations" }, ...stations.map((s) => ({ value: s._id, label: s.name }))]}
          />
        </div>
      )}

      {notice && (
        <Alert tone="success" onClose={() => setNotice(null)}>
          {notice}
        </Alert>
      )}
      <ErrorText>{error}</ErrorText>

      {groups.length === 0 && !queue.isLoading && (
        <Card>
          <EmptyState
            icon={ChefHat}
            title="All caught up"
            description="New tickets appear here as soon as they're sent."
          />
        </Card>
      )}
      {groups.length > 0 && shown.length === 0 && (
        <Card>
          <EmptyState icon={SearchX} title="Nothing here" description={FILTER_EMPTY[filter]} />
        </Card>
      )}

      {/* Tickets in rows of the chosen width (2, 3 or 4 across, or fit to the screen). Tickets in a row are the same height and a row is only as tall as its tallest ticket, so collapsed tickets leave no gaps; a long ticket scrolls inside its card. */}
      <div
        ref={boardRef}
        className="grid gap-4"
        style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}
        data-tour="kot-grid"
      >
        {shown.map((group) => (
          <KotTicket
            key={group.key ?? group.order._id}
            group={group}
            filter={filter}
            collapsed={Boolean(collapsed[group.key ?? group.order._id])}
            onToggle={() => toggleTicket(group.key ?? group.order._id)}
            canCancel={canCancel}
            sharesOrder={groups.some((g) => g !== group && g.order._id === group.order._id)}
            actions={actions}
          />
        ))}
      </div>

      {refunding && (
        <RefundDialog
          orderId={refunding._id}
          open
          onClose={() => setRefunding(null)}
          paidWith={refunding.paymentMethod}
        />
      )}
      <ReasonDialog
        open={cancellingOrder !== null}
        title="Cancel this order?"
        description="The order hasn't been paid, so it is simply cancelled and leaves the kitchen. The reason is recorded in the audit log."
        confirmLabel="Cancel order"
        danger
        options={CANCEL_OPTIONS}
        onCancel={() => setCancellingOrder(null)}
        onConfirm={async ({ option, note }) => {
          const label = ITEM_CANCEL_REASON_LABELS[option as ItemCancelReason] ?? option;
          await cancelWholeOrder.mutateAsync({
            orderId: cancellingOrder!._id,
            reason: note ? `${label}: ${note}` : label,
          });
          setCancellingOrder(null);
        }}
      />
      <ReasonDialog
        open={cancellingToken !== null}
        title={
          cancellingToken?.tokenNumber != null
            ? `Cancel token ${cancellingToken.tokenNumber}?`
            : "Cancel the dishes not sent yet?"
        }
        description="Only this ticket's dishes are cancelled. The table's other tokens and the table itself stay as they are. The reason is recorded in the audit log."
        confirmLabel="Cancel token"
        danger
        options={CANCEL_OPTIONS}
        onCancel={() => setCancellingToken(null)}
        onConfirm={async ({ option, note }) => {
          for (const item of cancellingToken!.items) {
            if (item.status === "cancelled" || item.status === "served") continue;
            await cancelItem.mutateAsync({ itemId: item._id, reason: option, note: note || undefined });
          }
          setCancellingToken(null);
        }}
      />
      <ReasonDialog
        open={cancelling !== null}
        title={cancelling ? `Cancel ${cancelling.foodName} x${cancelling.quantity}?` : ""}
        extra={
          cancelling ? <CancelQuantity total={cancelling.quantity} value={cancelQty} onChange={setCancelQty} /> : null
        }
        description="The kitchen already has this item, so the reason is recorded in the audit log."
        confirmLabel="Cancel item"
        danger
        options={CANCEL_OPTIONS}
        onCancel={() => setCancelling(null)}
        onConfirm={async ({ option, note }) => {
          await cancelItem.mutateAsync({
            itemId: cancelling!._id,
            reason: option,
            note: note || undefined,
            quantity: cancelQty < cancelling!.quantity ? cancelQty : undefined,
          });
          setCancelling(null);
        }}
      />
    </div>
  );
}
