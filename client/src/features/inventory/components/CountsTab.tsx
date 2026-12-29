import { ArrowDown, ArrowUp, ArrowUpDown, Check, Download, FileUp, Save } from "lucide-react";
import { Fragment, useMemo, useState } from "react";

import type { StockCountRecord, StockItem } from "../../../lib/types";
import { extractErrorMessage } from "../../../shared/api/client";
import { useMediaQuery } from "../../../shared/useMediaQuery";
import { Badge, Button, Card, ErrorText, Input, Select, TableWrap } from "../../../shared/ui/ui";
import type { LastCount } from "../api";
import { matchesSearch, qty, rupees } from "../format";
import { useCounts, useCreateCount, useGodownOn, useLastCounts, useStockItems } from "../queries";
import { downloadCountSheet } from "../stockExport";
import { CountImportDialog } from "./CountImportDialog";

const NO_ITEMS: StockItem[] = [];
const NO_COUNTS: StockCountRecord[] = [];
const NO_LAST: LastCount[] = [];

const PAGE = 30;
const MAX_PAST = 300;

type SortKey = "name" | "stock" | "counted";
type SortDir = "asc" | "desc";
interface Sort {
  key: SortKey;
  dir: SortDir;
}

/** The "Sort by" pick for phones, where the column headings are scrolled out of reach. */
const sortOptions = (stockLabel: string): { value: string; label: string }[] => [
  { value: "name:asc", label: "Item (A to Z)" },
  { value: "name:desc", label: "Item (Z to A)" },
  { value: "stock:asc", label: `${stockLabel} (low first)` },
  { value: "stock:desc", label: `${stockLabel} (high first)` },
  { value: "counted:asc", label: "Last counted (not counted first)" },
  { value: "counted:desc", label: "Last counted (newest first)" },
];

function formatWhen(iso: string) {
  return new Date(iso).toLocaleString([], { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
}

function SortHeading({
  label,
  sortKey,
  sort,
  onSort,
  right,
}: {
  label: string;
  sortKey: SortKey;
  sort: Sort;
  onSort: (key: SortKey) => void;
  right?: boolean;
}) {
  const active = sort.key === sortKey;
  const Arrow = !active ? ArrowUpDown : sort.dir === "asc" ? ArrowUp : ArrowDown;
  return (
    <th
      aria-sort={!active ? "none" : sort.dir === "asc" ? "ascending" : "descending"}
      className={right ? "text-right" : undefined}
    >
      <button
        type="button"
        onClick={() => onSort(sortKey)}
        className={`inline-flex items-center gap-1 font-semibold ${active ? "text-slate-900" : ""}`}
      >
        {label}
        <Arrow size={14} aria-hidden="true" className={active ? "text-orange-600" : "text-slate-300"} />
      </button>
    </th>
  );
}

export function CountsTab({ canEdit, search = "" }: { canEdit: boolean; search?: string }) {
  const items = (useStockItems().data ?? NO_ITEMS).filter((i) => i.isActive);
  const [pastLimit, setPastLimit] = useState(PAGE);
  const counts = useCounts(pastLimit).data ?? NO_COUNTS;
  const lastCounts = useLastCounts().data ?? NO_LAST;
  const create = useCreateCount();
  const godownOn = useGodownOn();
  // With a godown, a count is of the kitchen's shelf only; the godown has its own Update stock.
  const stockLabel = godownOn ? "Kitchen stock" : "System stock";
  const [counted, setCounted] = useState<Record<string, string>>({});
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [rowError, setRowError] = useState<{ id: string; message: string } | null>(null);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [savedId, setSavedId] = useState<string | null>(null);
  const [sort, setSort] = useState<Sort>({ key: "name", dir: "asc" });
  const [openId, setOpenId] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const entered = Object.entries(counted).filter(([, v]) => v !== "");
  const searching = search.trim() !== "";
  // A table from tablet width; on a phone every item is a card, so the count box and Save are never scrolled out of reach.
  const wide = useMediaQuery("(min-width: 768px)");

  const lastOf = useMemo(() => new Map(lastCounts.map((l) => [l.stockItemId, l])), [lastCounts]);

  const rows = useMemo(() => {
    const time = (id: string) => {
      const last = lastOf.get(id);
      return last ? new Date(last.countedAt).getTime() : -Infinity;
    };
    const sign = sort.dir === "asc" ? 1 : -1;
    const byName = (a: StockItem, b: StockItem) => a.name.localeCompare(b.name, undefined, { sensitivity: "base", numeric: true });
    return items
      .filter((i) => matchesSearch(search, i.name))
      .sort((a, b) => {
        let primary = 0;
        if (sort.key === "stock") primary = a.onHand - b.onHand;
        else if (sort.key === "counted") {
          const ta = time(a._id);
          const tb = time(b._id);
          // Two items that were never counted tie (−Infinity − −Infinity is NaN).
          primary = ta === tb ? 0 : ta < tb ? -1 : 1;
        } else primary = byName(a, b);
        return primary * sign || byName(a, b);
      });
  }, [items, search, sort, lastOf]);

  const emptyText = searching && items.length > 0 ? `No items match "${search.trim()}".` : "No stock items to count.";
  const hiddenEntered = entered.filter(([id]) => !rows.some((r) => r._id === id)).length;

  function pickSort(key: SortKey) {
    setSort((s) => (s.key === key ? { key, dir: s.dir === "asc" ? "desc" : "asc" } : { key, dir: "asc" }));
  }

  async function saveOne(item: StockItem) {
    const raw = counted[item._id];
    if (raw === undefined || raw === "") return;
    const value = Number(raw);
    if (!Number.isFinite(value) || value < 0) {
      setRowError({ id: item._id, message: "Enter a quantity of zero or more" });
      return;
    }
    setRowError(null);
    setSavedId(null);
    setSavingId(item._id);
    try {
      await create.mutateAsync({
        note: note.trim() || undefined,
        lines: [{ stockItemId: item._id, counted: value }],
      });
      setCounted((c) => {
        const next = { ...c };
        delete next[item._id];
        return next;
      });
      setSavedId(item._id);
      setTimeout(() => setSavedId((id) => (id === item._id ? null : id)), 3000);
    } catch (err) {
      setRowError({ id: item._id, message: extractErrorMessage(err) });
    } finally {
      setSavingId(null);
    }
  }

  const countInput = (item: StockItem, className: string) => (
    <Input
      aria-label={`Counted ${item.name}`}
      className={className}
      type="number"
      inputMode="decimal"
      min={0}
      step="any"
      value={counted[item._id] ?? ""}
      onChange={(e) => {
        setSavedId(null);
        setCounted((c) => ({ ...c, [item._id]: e.target.value }));
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          void saveOne(item);
        }
      }}
    />
  );

  const saveControl = (item: StockItem) => {
    const value = counted[item._id] ?? "";
    if (savedId === item._id && value === "") {
      return (
        <span className="inline-flex items-center gap-1 text-xs font-medium text-green-700">
          <Check size={14} aria-hidden="true" /> Saved
        </span>
      );
    }
    return (
      <Button
        type="button"
        size="sm"
        variant="secondary"
        icon={Save}
        aria-label={`Save count of ${item.name}`}
        title={value === "" ? "Type the counted quantity first" : `Save the count of ${item.name}`}
        loading={savingId === item._id}
        disabled={value === "" || create.isPending}
        onClick={() => void saveOne(item)}
      >
        Save
      </Button>
    );
  };

  const diffOf = (item: StockItem) => {
    const value = counted[item._id] ?? "";
    return value === "" ? null : Number(value) - item.onHand;
  };
  const diffTone = (diff: number | null) =>
    diff === null ? "text-slate-300" : diff < 0 ? "text-red-600" : diff > 0 ? "text-amber-700" : "text-green-700";

  const lastCountedText = (item: StockItem, last: LastCount | undefined) =>
    last ? (
      <>
        <span className="font-medium tabular-nums text-slate-800">{qty(last.counted, item.unit)}</span>
        <span className="block text-xs text-slate-500">
          {formatWhen(last.countedAt)}
          {last.variance !== 0 && (
            <span className={last.variance < 0 ? "text-red-600" : "text-amber-700"}>
              {" "}
              · {last.variance > 0 ? "+" : ""}
              {qty(last.variance, item.unit)}
            </span>
          )}
        </span>
      </>
    ) : (
      <span className="text-slate-400">Not counted yet</span>
    );

  const visibleCounts = counts.filter(
    (c) =>
      !searching ||
      matchesSearch(search, c.note, c.byName) ||
      c.lines.some((l) => matchesSearch(search, l.name))
  );

  return (
    <div className="flex flex-col gap-4">
      {canEdit && (
        <Card>
          <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="flex flex-wrap items-center gap-2 text-base font-semibold text-slate-900">
                Count stock
                {godownOn && <Badge tone="blue">Kitchen stock only</Badge>}
              </h2>
              <p className="text-sm text-slate-500">
                Enter what you find on the shelf and press Save on that item, or fill in several and use Save count to
                post them together. You can also fill in a count sheet and import it. Leave items you didn't count
                blank. Differences are posted as adjustments.
                {godownOn &&
                  " This counts only what is in the kitchen: the godown is not part of it. Correct the godown with Update stock on the Godown tab."}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" icon={Download} onClick={() => void downloadCountSheet(items)}>
                Download count sheet
              </Button>
              <Button variant="secondary" icon={FileUp} onClick={() => setImporting(true)}>
                Import counted sheet
              </Button>
            </div>
          </div>
          <CountImportDialog open={importing} onClose={() => setImporting(false)} />

          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm text-slate-600">
              {rows.length === items.length ? items.length : `${rows.length} of ${items.length}`} item
              {items.length === 1 ? "" : "s"}
            </p>
            <label className="flex items-center gap-2 text-sm text-slate-600 md:hidden">
              Sort by
              <Select
                className="!w-56"
                value={`${sort.key}:${sort.dir}`}
                onChange={(e) => {
                  const [key, dir] = e.target.value.split(":") as [SortKey, SortDir];
                  setSort({ key, dir });
                }}
              >
                {sortOptions(stockLabel).map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </Select>
            </label>
          </div>

          {wide ? (
            <TableWrap>
              <table className="w-full min-w-[44rem] text-sm">
                <thead>
                  <tr>
                    <SortHeading label="Item" sortKey="name" sort={sort} onSort={pickSort} />
                    <SortHeading label={stockLabel} sortKey="stock" sort={sort} onSort={pickSort} right />
                    <SortHeading label="Last counted" sortKey="counted" sort={sort} onSort={pickSort} right />
                    <th className="text-right">Counted</th>
                    <th className="text-right">Difference</th>
                    <th className="pb-2" />
                  </tr>
                </thead>
                <tbody>
                  {rows.map((item) => {
                    const diff = diffOf(item);
                    return (
                      <Fragment key={item._id}>
                        <tr className="border-t border-slate-100" data-count-item={item.name}>
                          <td className="font-medium text-slate-800">{item.name}</td>
                          <td className="text-right tabular-nums">{qty(item.onHand, item.unit)}</td>
                          <td className="text-right">{lastCountedText(item, lastOf.get(item._id))}</td>
                          <td className="text-right">{countInput(item, "!w-28 text-right")}</td>
                          <td className={`py-1.5 text-right tabular-nums ${diffTone(diff)}`}>
                            {diff === null ? "-" : qty(diff, item.unit)}
                          </td>
                          <td className="whitespace-nowrap text-right">{saveControl(item)}</td>
                        </tr>
                        {rowError?.id === item._id && (
                          <tr>
                            <td colSpan={6} className="pb-2">
                              <ErrorText>{rowError.message}</ErrorText>
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    );
                  })}
                  {rows.length === 0 && (
                    <tr>
                      <td colSpan={6} className="py-6 text-center text-slate-500">
                        {emptyText}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </TableWrap>
          ) : (
            <ul className="flex flex-col gap-2" role="list">
              {rows.map((item) => {
                const diff = diffOf(item);
                const last = lastOf.get(item._id);
                return (
                  <li key={item._id} className="rounded-lg border border-slate-200 p-3" data-count-item={item.name}>
                    <div className="flex items-start justify-between gap-2">
                      <p className="min-w-0 font-medium text-slate-800">{item.name}</p>
                      <p className="shrink-0 text-sm tabular-nums text-slate-600">
                        <span className="text-xs text-slate-400">{godownOn ? "Kitchen" : "System"} </span>
                        {qty(item.onHand, item.unit)}
                      </p>
                    </div>
                    <p className="mt-0.5 text-xs text-slate-500">
                      Last counted:{" "}
                      {last ? (
                        <>
                          <span className="font-medium tabular-nums text-slate-700">{qty(last.counted, item.unit)}</span> ·{" "}
                          {formatWhen(last.countedAt)}
                          {last.variance !== 0 && (
                            <span className={last.variance < 0 ? "text-red-600" : "text-amber-700"}>
                              {" "}
                              · {last.variance > 0 ? "+" : ""}
                              {qty(last.variance, item.unit)}
                            </span>
                          )}
                        </>
                      ) : (
                        <span className="text-slate-400">not yet</span>
                      )}
                    </p>
                    <div className="mt-2 flex items-center gap-2">
                      {countInput(item, "min-w-0 flex-1 text-right")}
                      <span className="w-20 shrink-0 text-right text-xs">
                        <span className={`tabular-nums ${diffTone(diff)}`}>{diff === null ? "" : qty(diff, item.unit)}</span>
                      </span>
                      <span className="shrink-0">{saveControl(item)}</span>
                    </div>
                    {rowError?.id === item._id && <ErrorText>{rowError.message}</ErrorText>}
                  </li>
                );
              })}
              {rows.length === 0 && <li className="py-6 text-center text-sm text-slate-500">{emptyText}</li>}
            </ul>
          )}
          <div className="mt-3 flex flex-wrap items-end gap-2">
            <Input
              className="!w-72"
              placeholder="Note, e.g. Sunday night count"
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
            <Button
              type="button"
              disabled={create.isPending || entered.length === 0}
              loading={create.isPending && savingId === null}
              onClick={async () => {
                setError(null);
                setRowError(null);
                try {
                  await create.mutateAsync({
                    note: note.trim() || undefined,
                    lines: entered.map(([stockItemId, v]) => ({
                      stockItemId,
                      counted: Number(v),
                    })),
                  });
                  setCounted({});
                  setNote("");
                } catch (err) {
                  setError(extractErrorMessage(err));
                }
              }}
            >
              Save count ({entered.length})
            </Button>
            {hiddenEntered > 0 && (
              <span className="text-xs text-slate-500">
                {hiddenEntered} typed count{hiddenEntered === 1 ? " is" : "s are"} hidden by the search and will be saved too.
              </span>
            )}
          </div>
          <ErrorText>{error}</ErrorText>
        </Card>
      )}

      <Card>
        <h2 className="mb-4 text-base font-semibold text-slate-900">Past counts</h2>
        {counts.length === 0 && <p className="text-sm text-slate-400">No counts yet.</p>}
        {counts.length > 0 && visibleCounts.length === 0 && (
          <p className="text-sm text-slate-500">
            No counts{counts.length >= pastLimit ? " among the latest" : ""} match "{search.trim()}".
          </p>
        )}
        <ul className="flex flex-col divide-y divide-slate-100">
          {visibleCounts.map((count) => {
            // While searching by item, the open count lists the lines of that item, unless the count itself matched.
            const wholeCount = !searching || matchesSearch(search, count.note, count.byName);
            const lines = wholeCount ? count.lines : count.lines.filter((l) => matchesSearch(search, l.name));
            return (
              <li key={count._id} className="py-2">
                <button
                  type="button"
                  className="flex w-full items-center justify-between gap-3 text-left text-sm"
                  onClick={() => setOpenId(openId === count._id ? null : count._id)}
                >
                  <span>
                    {new Date(count.countedAt).toLocaleString([], {
                      dateStyle: "medium",
                      timeStyle: "short",
                    })}
                    <span className="text-slate-500">
                      {" "}
                      · {count.lines.length} item{count.lines.length === 1 ? "" : "s"}
                      {count.lines.length === 1 ? ` (${count.lines[0].name})` : ""}
                      {count.note ? ` · ${count.note}` : ""}
                      {count.byName ? ` · ${count.byName}` : ""}
                    </span>
                  </span>
                  <span
                    className={`font-semibold tabular-nums ${count.varianceValue < 0 ? "text-red-600" : "text-slate-700"}`}
                  >
                    {rupees(count.varianceValue)}
                  </span>
                </button>
                {openId === count._id && (
                  <table className="mt-2 w-full text-xs">
                    <tbody>
                      {lines.map((l) => (
                        <tr key={l.stockItemId} className="border-t border-slate-100">
                          <td>{l.name}</td>
                          <td className="text-right tabular-nums">expected {qty(l.expected, l.unit)}</td>
                          <td className="text-right tabular-nums">counted {qty(l.counted, l.unit)}</td>
                          <td className={`py-1 text-right tabular-nums ${l.variance < 0 ? "text-red-600" : ""}`}>
                            {qty(l.variance, l.unit)} ({rupees(l.value)})
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </li>
            );
          })}
        </ul>
        {counts.length >= pastLimit && pastLimit < MAX_PAST && (
          <div className="mt-3 text-center">
            <Button variant="secondary" onClick={() => setPastLimit((n) => Math.min(MAX_PAST, n + PAGE))}>
              Show older counts
            </Button>
          </div>
        )}
      </Card>
    </div>
  );
}
