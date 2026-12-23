import { ArrowRight, ArrowRightLeft, Plus, Trash2 } from "lucide-react";
import { Fragment, useState } from "react";

import type { StockItem, StockStore, StockTransferRow } from "../../../lib/types";
import { extractErrorMessage } from "../../../shared/api/client";
import { DATE_TIME, MONEY, sheet } from "../../../shared/export/excel";
import { Dialog } from "../../../shared/ui/Dialog";
import { ExcelButton } from "../../../shared/ui/ExcelButton";
import { Badge, Button, Card, ErrorText, Input, Select, TableWrap } from "../../../shared/ui/ui";
import { useMediaQuery } from "../../../shared/useMediaQuery";
import { daysAgo, isoDate, matchesSearch, qty, rupees, STORE_LABEL, unitShort } from "../format";
import { useCreateTransfer, useStockItems, useTransfers } from "../queries";
import { BuyStockForm, Ledger, UpdateStockForm } from "./StockTab";

const NO_ITEMS: StockItem[] = [];
const NO_TRANSFERS: StockTransferRow[] = [];

interface Line {
  stockItemId: string;
  quantity: string;
}

const heldIn = (item: StockItem, store: StockStore) => (store === "godown" ? item.godownOnHand : item.onHand);

/** Moves stock between the godown and the kitchen: one or several items, in either direction. */
function TransferDialog({
  items,
  initialItemId,
  initialFrom,
  onClose,
}: {
  items: StockItem[];
  initialItemId?: string;
  initialFrom: StockStore;
  onClose: () => void;
}) {
  const create = useCreateTransfer();
  const [from, setFrom] = useState<StockStore>(initialFrom);
  const to: StockStore = from === "godown" ? "kitchen" : "godown";
  const [lines, setLines] = useState<Line[]>([{ stockItemId: initialItemId ?? "", quantity: "" }]);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);

  const itemOf = (id: string) => items.find((i) => i._id === id);
  const chosen = new Set(lines.map((l) => l.stockItemId).filter(Boolean));
  const update = (index: number, patch: Partial<Line>) =>
    setLines((ls) => ls.map((l, i) => (i === index ? { ...l, ...patch } : l)));

  async function submit() {
    setError(null);
    const filled = lines.filter((l) => l.stockItemId || l.quantity !== "");
    if (filled.length === 0) return setError("Choose an item and how much to move");
    for (const line of filled) {
      const item = itemOf(line.stockItemId);
      const amount = Number(line.quantity);
      if (!item) return setError("Choose the item on every line");
      if (!(amount > 0)) return setError(`Enter how much ${item.name} to move`);
      if (amount > heldIn(item, from) + 0.0005) {
        return setError(
          `Only ${qty(Math.max(heldIn(item, from), 0), item.unit)} of ${item.name} is in the ${STORE_LABEL[from].toLowerCase()}`
        );
      }
    }
    try {
      await create.mutateAsync({
        from,
        to,
        note: note.trim() || undefined,
        lines: filled.map((l) => ({ stockItemId: l.stockItemId, quantity: Number(l.quantity) })),
      });
      onClose();
    } catch (err) {
      setError(extractErrorMessage(err));
    }
  }

  return (
    <Dialog
      open
      onClose={onClose}
      size="lg"
      title="Move stock"
      description="Take stock out of one store and put it in the other. The total of each item stays the same."
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
      footer={
        <>
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" icon={ArrowRightLeft} loading={create.isPending}>
            Move to the {STORE_LABEL[to].toLowerCase()}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-end gap-3">
          <label className="text-sm font-medium text-slate-700">
            Move from
            <Select
              className="mt-1 !w-56"
              value={from}
              onChange={(e) => {
                setFrom(e.target.value as StockStore);
                setLines((ls) => ls.map((l) => ({ ...l, quantity: "" })));
              }}
            >
              <option value="godown">Godown to kitchen</option>
              <option value="kitchen">Kitchen back to godown</option>
            </Select>
          </label>
          <label className="min-w-[12rem] flex-1 text-sm font-medium text-slate-700">
            Note (optional)
            <Input
              className="mt-1"
              placeholder="e.g. For the weekend rush"
              value={note}
              maxLength={200}
              onChange={(e) => setNote(e.target.value)}
            />
          </label>
        </div>

        <ul className="flex flex-col gap-2" role="list">
          {lines.map((line, index) => {
            const item = itemOf(line.stockItemId);
            const available = item ? heldIn(item, from) : 0;
            return (
              <li key={index} className="flex flex-wrap items-end gap-2 rounded-lg bg-slate-50 p-2">
                <label className="min-w-[12rem] flex-1 text-xs font-medium text-slate-600">
                  Item
                  <Select
                    className="mt-1"
                    aria-label={`Item ${index + 1}`}
                    value={line.stockItemId}
                    onChange={(e) => update(index, { stockItemId: e.target.value, quantity: "" })}
                  >
                    <option value="">Choose an item</option>
                    {items.map((i) => (
                      <option
                        key={i._id}
                        value={i._id}
                        disabled={(chosen.has(i._id) && i._id !== line.stockItemId) || heldIn(i, from) <= 0}
                      >
                        {i.name} ({qty(Math.max(heldIn(i, from), 0), i.unit)} in the {STORE_LABEL[from].toLowerCase()})
                      </option>
                    ))}
                  </Select>
                </label>
                <label className="text-xs font-medium text-slate-600">
                  Quantity {item && `(${unitShort(item.unit)})`}
                  <Input
                    className="mt-1 !w-32 text-right"
                    aria-label={`Quantity ${index + 1}`}
                    type="number"
                    inputMode="decimal"
                    min={0}
                    step="any"
                    value={line.quantity}
                    onChange={(e) => update(index, { quantity: e.target.value })}
                  />
                </label>
                {item && available > 0 && (
                  <button
                    type="button"
                    className="pb-2 text-xs font-medium text-orange-700 hover:underline"
                    onClick={() => update(index, { quantity: String(available) })}
                  >
                    Move all
                  </button>
                )}
                {lines.length > 1 && (
                  <button
                    type="button"
                    aria-label={`Remove line ${index + 1}`}
                    className="mb-1 rounded-md p-2 text-slate-400 hover:bg-slate-200 hover:text-red-600"
                    onClick={() => setLines((ls) => ls.filter((_, i) => i !== index))}
                  >
                    <Trash2 size={16} aria-hidden="true" />
                  </button>
                )}
              </li>
            );
          })}
        </ul>
        <div>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            icon={Plus}
            onClick={() => setLines((ls) => [...ls, { stockItemId: "", quantity: "" }])}
          >
            Add another item
          </Button>
        </div>
        <ErrorText>{error}</ErrorText>
      </div>
    </Dialog>
  );
}

const StoreArrow = ({ from, to }: { from: StockStore; to: StockStore }) => (
  <span className="inline-flex items-center gap-1 whitespace-nowrap">
    {STORE_LABEL[from]} <ArrowRight size={13} aria-hidden="true" className="text-slate-400" /> {STORE_LABEL[to]}
  </span>
);

/**
 * The godown: a backup store for bulk stock, next to the kitchen's. Buy into it, move what the kitchen needs over to the
 * kitchen, correct its count and see what was moved. Orders only ever use the kitchen's stock.
 */
export function GodownTab({ canEdit, search = "" }: { canEdit: boolean; search?: string }) {
  const stock = useStockItems();
  const items = (stock.data ?? NO_ITEMS).filter((i) => i.isActive);
  const [onlyStocked, setOnlyStocked] = useState(false);
  const [moving, setMoving] = useState<{ itemId?: string; from: StockStore } | null>(null);
  const [open, setOpen] = useState<{ id: string; panel: "buy" | "update" | "history" } | null>(null);
  const [from, setFrom] = useState(daysAgo(29));
  const [to, setTo] = useState(isoDate(new Date()));
  const history = useTransfers({ from, to });

  const stocked = items.filter((i) => i.godownOnHand > 0);
  const shown = items.filter((i) => (!onlyStocked || i.godownOnHand > 0) && matchesSearch(search, i.name));
  const worth = stocked.reduce((sum, i) => sum + i.godownValue, 0);
  const moves = (history.data?.rows ?? NO_TRANSFERS).filter((r) => matchesSearch(search, r.name, r.note, r.byName));
  const searching = search.trim() !== "";
  const wide = useMediaQuery("(min-width: 768px)");
  const toggle = (id: string, panel: "buy" | "update" | "history") =>
    setOpen(open?.id === id && open.panel === panel ? null : { id, panel });
  const emptyText =
    searching && items.length > 0
      ? `No items match "${search.trim()}".`
      : onlyStocked && items.length > 0
        ? "Nothing is in the godown yet. Use Add stock on an item, or turn the filter off."
        : "Add stock items on the Stock tab first.";

  const actions = (item: StockItem) => (
    <div className="flex flex-wrap justify-end gap-x-3 gap-y-1 text-xs font-medium">
      {canEdit && (
        <>
          <button
            type="button"
            disabled={item.godownOnHand <= 0}
            className="rounded-md px-2 py-1 text-sm font-medium text-orange-700 transition-colors hover:bg-orange-50 disabled:text-slate-300 disabled:hover:bg-transparent"
            onClick={() => setMoving({ itemId: item._id, from: "godown" })}
          >
            Move to kitchen
          </button>
          <button
            type="button"
            className="rounded-md px-2 py-1 text-sm font-medium text-emerald-700 transition-colors hover:bg-emerald-50"
            onClick={() => toggle(item._id, "buy")}
          >
            Add stock
          </button>
          <button
            type="button"
            className="rounded-md px-2 py-1 text-sm font-medium text-slate-600 transition-colors hover:bg-slate-100"
            onClick={() => toggle(item._id, "update")}
          >
            Update stock
          </button>
        </>
      )}
      <button
        type="button"
        className="rounded-md px-2 py-1 text-sm font-medium text-slate-600 transition-colors hover:bg-slate-100"
        onClick={() => toggle(item._id, "history")}
      >
        History
      </button>
    </div>
  );

  const panel = (item: StockItem) =>
    open?.id === item._id &&
    (open.panel === "buy" ? (
      <BuyStockForm item={item} store="godown" onDone={() => setOpen(null)} />
    ) : open.panel === "update" ? (
      <UpdateStockForm item={item} store="godown" onDone={() => setOpen(null)} />
    ) : (
      <Ledger item={item} />
    ));

  return (
    <div className="flex flex-col gap-4">
      <Card>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Godown</h2>
            <p className="text-sm text-slate-500">
              Your backup store for bulk stock. Purchases are recorded into the godown. Orders, the Stock count and the
              running-low alert use the kitchen's stock only, so move what the kitchen needs over from here with{" "}
              <b>Move to kitchen</b>. Correct the godown's own count with <b>Update stock</b>.
            </p>
            <p className="mt-2 text-sm text-slate-600">
              {stocked.length} item{stocked.length === 1 ? "" : "s"} in the godown · worth{" "}
              <span className="font-semibold">{rupees(worth)}</span>
            </p>
            <label className="mt-2 flex items-center gap-2 text-sm text-slate-700">
              <input type="checkbox" checked={onlyStocked} onChange={(e) => setOnlyStocked(e.target.checked)} />
              Only items that have stock in the godown
            </label>
          </div>
          {canEdit && (
            <div className="flex flex-wrap gap-2" data-tour="godown-move">
              <Button icon={ArrowRightLeft} onClick={() => setMoving({ from: "godown" })}>
                Move stock
              </Button>
            </div>
          )}
        </div>
      </Card>

      <Card>
        {!wide ? (
          <ul className="flex flex-col gap-3">
            {shown.map((item) => (
              <li key={item._id} className="rounded-lg border border-slate-200 p-3" data-godown-item={item.name}>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium text-slate-800">{item.name}</span>
                  {item.category === "disposable" && <Badge tone="gray">Disposable</Badge>}
                  {item.category === "vegetable" && <Badge tone="green">Vegetable</Badge>}
                  {item.low && <Badge tone="red">Low in kitchen</Badge>}
                </div>
                <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-sm">
                  <dt className="text-slate-500">In godown</dt>
                  <dd className="text-right font-medium tabular-nums">{qty(item.godownOnHand, item.unit)}</dd>
                  <dt className="text-slate-500">In kitchen</dt>
                  <dd className={`text-right tabular-nums ${item.onHand < 0 ? "text-red-600" : "text-slate-600"}`}>
                    {qty(item.onHand, item.unit)}
                  </dd>
                  <dt className="text-slate-500">Total</dt>
                  <dd className="text-right tabular-nums text-slate-600">{qty(item.totalOnHand, item.unit)}</dd>
                  <dt className="text-slate-500">Godown worth</dt>
                  <dd className="text-right tabular-nums">{rupees(item.godownValue)}</dd>
                </dl>
                <div className="mt-2 border-t border-slate-100 pt-2">{actions(item)}</div>
                {open?.id === item._id && <div className="mt-2">{panel(item)}</div>}
              </li>
            ))}
            {shown.length === 0 && <li className="py-6 text-center text-sm text-slate-500">{emptyText}</li>}
          </ul>
        ) : (
          <TableWrap>
            <table className="w-full min-w-[44rem] text-sm">
              <thead>
                <tr>
                  <th>Item</th>
                  <th className="text-right">In godown</th>
                  <th className="text-right">In kitchen</th>
                  <th className="text-right">Total</th>
                  <th className="text-right">Godown worth</th>
                  <th className="pb-2" />
                </tr>
              </thead>
              <tbody>
                {shown.map((item) => (
                  <Fragment key={item._id}>
                    <tr className="border-t border-slate-100" data-godown-item={item.name}>
                      <td>
                        <span className="font-medium text-slate-800">{item.name}</span>{" "}
                        {item.category === "disposable" && <Badge tone="gray">Disposable</Badge>}{" "}
                        {item.category === "vegetable" && <Badge tone="green">Vegetable</Badge>}{" "}
                        {item.low && <Badge tone="red">Low in kitchen</Badge>}
                      </td>
                      <td className="text-right font-medium tabular-nums">{qty(item.godownOnHand, item.unit)}</td>
                      <td className={`text-right tabular-nums ${item.onHand < 0 ? "text-red-600" : "text-slate-600"}`}>
                        {qty(item.onHand, item.unit)}
                      </td>
                      <td className="text-right tabular-nums text-slate-600">{qty(item.totalOnHand, item.unit)}</td>
                      <td className="text-right tabular-nums">{rupees(item.godownValue)}</td>
                      <td>{actions(item)}</td>
                    </tr>
                    {open?.id === item._id && (
                      <tr>
                        <td colSpan={6} className="pb-3">
                          {panel(item)}
                        </td>
                      </tr>
                    )}
                  </Fragment>
                ))}
                {shown.length === 0 && (
                  <tr>
                    <td colSpan={6} className="py-6 text-center text-slate-500">
                      {emptyText}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </TableWrap>
        )}
      </Card>

      <Card>
        <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Moved between the stores</h2>
            {history.data && (
              <p className="text-sm text-slate-500">
                {moves.length} item{moves.length === 1 ? "" : "s"} moved
              </p>
            )}
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <ExcelButton
              fileName={`godown-moves-${from}-to-${to}`}
              disabled={moves.length === 0}
              sheets={() => [
                sheet({
                  name: "Moved stock",
                  rows: moves,
                  columns: [
                    { header: "Date", value: (r) => new Date(r.createdAt), format: DATE_TIME, width: 18 },
                    { header: "Item", value: (r) => r.name, width: 26 },
                    { header: "Unit", value: (r) => unitShort(r.unit) },
                    { header: "Quantity", value: (r) => r.quantity },
                    { header: "From", value: (r) => STORE_LABEL[r.from], width: 10 },
                    { header: "To", value: (r) => STORE_LABEL[r.to], width: 10 },
                    { header: "Value", value: (r) => r.value, format: MONEY, width: 12 },
                    { header: "Note", value: (r) => r.note, width: 30 },
                    { header: "By", value: (r) => r.byName, width: 16 },
                  ],
                }),
              ]}
            />
            <label className="text-xs font-medium text-slate-600">
              From
              <Input className="mt-1 !w-40" type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} />
            </label>
            <label className="text-xs font-medium text-slate-600">
              To
              <Input className="mt-1 !w-40" type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} />
            </label>
          </div>
        </div>
        <ErrorText>{history.error ? extractErrorMessage(history.error) : null}</ErrorText>
        {moves.length === 0 ? (
          <p className="py-6 text-center text-sm text-slate-400">
            {searching && (history.data?.rows.length ?? 0) > 0
              ? `Nothing moved in these dates matches "${search.trim()}".`
              : "Nothing was moved in these dates."}
          </p>
        ) : (
          !wide ? (
            <ul className="flex flex-col gap-2">
              {moves.map((r) => (
                <li key={r._id} className="rounded-lg border border-slate-200 p-3 text-sm">
                  <div className="flex items-start justify-between gap-3">
                    <span className="font-medium text-slate-800">{r.name}</span>
                    <span className="whitespace-nowrap font-medium tabular-nums">{qty(r.quantity, r.unit)}</span>
                  </div>
                  <div className="mt-1">
                    <StoreArrow from={r.from} to={r.to} />
                  </div>
                  <p className="mt-1 text-xs text-slate-500">
                    {new Date(r.createdAt).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}
                    {r.byName && <span> · {r.byName}</span>}
                  </p>
                  {r.note && <p className="mt-1 text-xs text-slate-600">{r.note}</p>}
                </li>
              ))}
            </ul>
          ) : (
            <TableWrap>
              <table className="w-full min-w-[36rem] text-sm">
                <thead>
                  <tr>
                    <th>When</th>
                    <th>Item</th>
                    <th className="text-right">Quantity</th>
                    <th>Moved</th>
                    <th>Note</th>
                  </tr>
                </thead>
                <tbody>
                  {moves.map((r) => (
                    <tr key={r._id} className="border-t border-slate-100 align-top">
                      <td className="whitespace-nowrap">
                        {new Date(r.createdAt).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}
                      </td>
                      <td className="font-medium text-slate-800">{r.name}</td>
                      <td className="text-right tabular-nums">{qty(r.quantity, r.unit)}</td>
                      <td>
                        <StoreArrow from={r.from} to={r.to} />
                      </td>
                      <td className="text-xs text-slate-600">
                        {r.note}
                        {r.byName && <span className="text-slate-400"> · {r.byName}</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableWrap>
          )
        )}
      </Card>

      {moving && (
        <TransferDialog
          key={`${moving.itemId ?? "any"}-${moving.from}`}
          items={items}
          initialItemId={moving.itemId}
          initialFrom={moving.from}
          onClose={() => setMoving(null)}
        />
      )}
    </div>
  );
}
