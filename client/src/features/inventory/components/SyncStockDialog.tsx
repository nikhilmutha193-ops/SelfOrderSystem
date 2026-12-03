import { useMemo, useState } from "react";

import type { StockItem } from "../../../lib/types";
import { extractErrorMessage } from "../../../shared/api/client";
import { Dialog } from "../../../shared/ui/Dialog";
import { Alert, Button, ErrorText, Input, SearchInput } from "../../../shared/ui/ui";
import { qty, rupees, unitShort } from "../format";
import { useSyncStock } from "../queries";

interface Row {
  count: string;
  value: string;
  valueEdited: boolean;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Sync stock with what is really there: type the current count and, if it differs, the value of that stock in
 * rupees. Only the rows that changed are saved. A new count is posted as an adjustment; a new value sets the item's
 * average cost (value divided by count).
 */
export function SyncStockDialog({ open, items, onClose }: { open: boolean; items: StockItem[]; onClose: () => void }) {
  const sync = useSyncStock();
  const [rows, setRows] = useState<Record<string, Row>>({});
  const [filter, setFilter] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const rowOf = (item: StockItem): Row =>
    rows[item._id] ?? { count: String(item.onHand), value: String(round2(item.value)), valueEdited: false };
  // Until the value is typed by hand it follows the count at the item's current cost.
  const valueOf = (item: StockItem, row: Row) =>
    row.valueEdited ? Number(row.value) : round2(Math.max(Number(row.count) || 0, 0) * item.avgCost);

  const changes = useMemo(
    () =>
      items.flatMap((item) => {
        const row = rows[item._id];
        if (!row) return [];
        const counted = row.count.trim() !== "" && Number(row.count) !== item.onHand ? Number(row.count) : undefined;
        const value = row.valueEdited && row.value.trim() !== "" && Number(row.value) !== round2(item.value) ? Number(row.value) : undefined;
        return counted === undefined && value === undefined ? [] : [{ item, counted, value }];
      }),
    [items, rows]
  );

  function update(item: StockItem, patch: Partial<Row>) {
    setDone(null);
    setRows((prev) => ({ ...prev, [item._id]: { ...rowOf(item), ...patch } }));
  }

  function close() {
    setRows({});
    setFilter("");
    setNote("");
    setError(null);
    setDone(null);
    onClose();
  }

  async function save() {
    setError(null);
    for (const c of changes) {
      if ((c.counted !== undefined && !(c.counted >= 0)) || (c.value !== undefined && !(c.value >= 0))) {
        return setError(`${c.item.name}: enter a number that is not negative`);
      }
    }
    try {
      const result = await sync.mutateAsync({
        note: note.trim() || undefined,
        lines: changes.map((c) => ({ stockItemId: c.item._id, counted: c.counted, value: c.value })),
      });
      setRows({});
      setDone(`Synced: ${result.counted} count(s) saved, ${result.costsChanged} value(s) changed`);
    } catch (err) {
      setError(extractErrorMessage(err));
    }
  }

  const shown = items.filter((i) => i.name.toLowerCase().includes(filter.trim().toLowerCase()));

  return (
    <Dialog
      open={open}
      onClose={close}
      size="xl"
      title="Sync stock"
      description="Type the count that is really on the shelf, and the value of that stock if it is different. Only changed rows are saved."
      footer={
        <>
          <Button type="button" variant="secondary" onClick={close}>
            Close
          </Button>
          <Button type="button" loading={sync.isPending} disabled={changes.length === 0} onClick={() => void save()}>
            Sync {changes.length} item{changes.length === 1 ? "" : "s"}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <SearchInput
            className="w-56"
            placeholder="Find an item"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
          <Input
            className="min-w-[12rem] flex-1"
            maxLength={200}
            placeholder="Note (optional), for example month-end count"
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </div>
        {done && <Alert tone="success">{done}</Alert>}
        <ErrorText>{error}</ErrorText>
        <div className="max-h-[55vh] overflow-auto rounded-md border border-slate-200">
          <table className="w-full min-w-[40rem] text-sm">
            <thead className="sticky top-0 bg-slate-50">
              <tr>
                <th className="px-2 py-2 text-left">Item</th>
                <th className="px-2 py-2 text-right">Now in system</th>
                <th className="px-2 py-2 text-right">Current count</th>
                <th className="px-2 py-2 text-right">Value (₹)</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((item) => {
                const row = rowOf(item);
                const changed = changes.some((c) => c.item._id === item._id);
                return (
                  <tr key={item._id} className={`border-t border-slate-100 ${changed ? "bg-amber-50/60" : ""}`}>
                    <td className="px-2 py-1.5 font-medium text-slate-800">{item.name}</td>
                    <td className="px-2 py-1.5 text-right tabular-nums text-slate-500">
                      {qty(item.onHand, item.unit)}
                      <span className="block text-xs">{rupees(item.value)}</span>
                    </td>
                    <td className="px-2 py-1.5 text-right">
                      <div className="flex items-center justify-end gap-1">
                        <Input
                          aria-label={`Current count of ${item.name}`}
                          className="!w-28 text-right"
                          type="number"
                          min={0}
                          step="any"
                          value={row.count}
                          onChange={(e) => update(item, { count: e.target.value })}
                        />
                        <span className="w-8 text-left text-xs text-slate-500">{unitShort(item.unit)}</span>
                      </div>
                    </td>
                    <td className="px-2 py-1.5 text-right">
                      <Input
                        aria-label={`Value of ${item.name}`}
                        className="ml-auto !w-28 text-right"
                        type="number"
                        min={0}
                        step="any"
                        value={row.valueEdited ? row.value : String(valueOf(item, row))}
                        onChange={(e) => update(item, { value: e.target.value, valueEdited: true })}
                      />
                    </td>
                  </tr>
                );
              })}
              {shown.length === 0 && (
                <tr>
                  <td colSpan={4} className="py-6 text-center text-slate-400">
                    No items to sync.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </Dialog>
  );
}
