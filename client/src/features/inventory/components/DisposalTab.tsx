import { useState } from "react";

import type { DisposalReason, DisposalRow, StockItem, StockStore } from "../../../lib/types";
import { extractErrorMessage } from "../../../shared/api/client";
import { DATE, MONEY, sheet } from "../../../shared/export/excel";
import { ExcelButton } from "../../../shared/ui/ExcelButton";
import { Badge, Button, Card, ErrorText, Input, Select, TableWrap } from "../../../shared/ui/ui";
import { DISPOSAL_REASON_LABEL, daysAgo, isoDate, matchesSearch, qty, rupees, STORE_LABEL, unitShort } from "../format";
import { useCreateDisposal, useDisposals, useGodownAccess, useGodownOn, useStockItems } from "../queries";

const NO_ITEMS: StockItem[] = [];
const NO_ROWS: DisposalRow[] = [];
const REASONS = Object.keys(DISPOSAL_REASON_LABEL) as DisposalReason[];

/** Stock thrown away or sent back, kept apart from everyday wastage: what, how much, why, and what it cost. */
export function DisposalTab({ canEdit, search = "" }: { canEdit: boolean; search?: string }) {
  const items = (useStockItems().data ?? NO_ITEMS).filter((i) => i.isActive);
  const [from, setFrom] = useState(daysAgo(29));
  const [to, setTo] = useState(isoDate(new Date()));
  const list = useDisposals({ from, to });
  const create = useCreateDisposal();
  const godownOn = useGodownOn();
  // Throwing away from the godown needs edit access to it; a login that may only view it can still see the records.
  const godownAccess = useGodownAccess();
  const godownEditable = godownOn && godownAccess === "edit";
  const [store, setStore] = useState<StockStore>("kitchen");
  // The search finds a record by its item, reason, note or who did it.
  const searching = search.trim() !== "";
  const rows = (list.data?.rows ?? NO_ROWS).filter(
    (r) => !searching || matchesSearch(search, r.name, DISPOSAL_REASON_LABEL[r.reason], r.note, r.byName)
  );
  const rowsValue = searching ? rows.reduce((sum, r) => sum + r.value, 0) : (list.data?.totalValue ?? 0);

  const [stockItemId, setStockItemId] = useState("");
  const [quantity, setQuantity] = useState("");
  const [reason, setReason] = useState<DisposalReason>("expired");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const chosen = items.find((i) => i._id === stockItemId);
  const held = (i: StockItem) => (store === "godown" ? i.godownOnHand : i.onHand);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setDone(null);
    const amount = Number(quantity);
    if (!chosen) return setError("Choose a stock item");
    if (!(amount > 0)) return setError("Enter a quantity above zero");
    try {
      const row = await create.mutateAsync({
        stockItemId,
        quantity: amount,
        reason,
        ...(godownEditable && { store }),
        note: note.trim() || undefined,
      });
      setDone(`${qty(row.quantity, row.unit)} ${row.name} disposed of (${rupees(row.value)})`);
      setQuantity("");
      setNote("");
    } catch (err) {
      setError(extractErrorMessage(err));
    }
  }

  return (
    <div className="flex flex-col gap-4">
      {canEdit && (
        <Card>
          <h2 className="mb-1 text-base font-semibold text-slate-900">Throw away stock</h2>
          <p className="mb-3 text-sm text-slate-500">
            Record stock that is thrown away or sent back. It comes off the stock on hand at its average cost.
          </p>
          <form className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" onSubmit={submit}>
            {godownEditable && (
              <label className="text-sm font-medium text-slate-700">
                Thrown away from
                <Select className="mt-1" value={store} onChange={(e) => setStore(e.target.value as StockStore)}>
                  <option value="kitchen">Kitchen</option>
                  <option value="godown">Godown</option>
                </Select>
              </label>
            )}
            <label className="text-sm font-medium text-slate-700">
              Item
              <Select className="mt-1" value={stockItemId} onChange={(e) => setStockItemId(e.target.value)}>
                <option value="">Choose an item</option>
                {items.map((i) => (
                  <option key={i._id} value={i._id}>
                    {i.name} ({qty(held(i), i.unit)} {godownEditable ? `in the ${STORE_LABEL[store].toLowerCase()}` : "in stock"})
                  </option>
                ))}
              </Select>
            </label>
            <label className="text-sm font-medium text-slate-700">
              Quantity{chosen ? ` (${unitShort(chosen.unit)})` : ""}
              <Input
                className="mt-1"
                type="number"
                inputMode="decimal"
                min={0}
                step="any"
                value={quantity}
                onChange={(e) => setQuantity(e.target.value)}
              />
            </label>
            <label className="text-sm font-medium text-slate-700">
              Reason
              <Select className="mt-1" value={reason} onChange={(e) => setReason(e.target.value as DisposalReason)}>
                {REASONS.map((r) => (
                  <option key={r} value={r}>
                    {DISPOSAL_REASON_LABEL[r]}
                  </option>
                ))}
              </Select>
            </label>
            <label className="text-sm font-medium text-slate-700">
              Note (optional)
              <Input className="mt-1" maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} />
            </label>
            <div className="flex flex-wrap items-center gap-3 sm:col-span-2 lg:col-span-4">
              <Button type="submit" loading={create.isPending}>
                Record disposal
              </Button>
              {done && <span className="text-sm text-emerald-700">{done}</span>}
              <ErrorText>{error}</ErrorText>
            </div>
          </form>
        </Card>
      )}

      <Card>
        <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Thrown away: history</h2>
            {list.data && (
              <p className="text-sm text-slate-500">
                {rows.length} disposal{rows.length === 1 ? "" : "s"} · worth{" "}
                <span className={rowsValue > 0 ? "font-semibold text-red-600" : ""}>{rupees(rowsValue)}</span>
              </p>
            )}
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <ExcelButton
              fileName={`stock-disposal-${from}-to-${to}`}
              disabled={!list.data}
              sheets={() => [
                sheet({
                  name: "Disposal",
                  rows,
                  columns: [
                    { header: "Date", value: (r) => new Date(r.createdAt), format: DATE, width: 18 },
                    { header: "Item", value: (r) => r.name, width: 26 },
                    { header: "Unit", value: (r) => unitShort(r.unit) },
                    { header: "Quantity", value: (r) => r.quantity },
                    { header: "Reason", value: (r) => DISPOSAL_REASON_LABEL[r.reason] },
                    ...(godownOn ? [{ header: "From", value: (r: DisposalRow) => STORE_LABEL[r.store ?? "kitchen"], width: 10 }] : []),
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
        <ErrorText>{list.error ? extractErrorMessage(list.error) : null}</ErrorText>
        {list.data && rows.length === 0 ? (
          <p className="py-6 text-center text-sm text-slate-400">
            {searching && list.data.rows.length > 0
              ? `No disposals in these dates match "${search.trim()}".`
              : "No disposals in these dates."}
          </p>
        ) : (
          <TableWrap>
            <table className="ui-table w-full text-sm">
              <thead>
                <tr>
                  <th className="text-left">When</th>
                  <th className="text-left">Item</th>
                  <th className="text-right">Quantity</th>
                  <th className="text-left">Reason</th>
                  <th className="text-right">Value</th>
                  <th className="text-left">By</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r._id}>
                    <td className="whitespace-nowrap">
                      {new Date(r.createdAt).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}
                    </td>
                    <td>
                      {r.name}
                      {r.store === "godown" && (
                        <span className="ml-1.5 align-middle">
                          <Badge tone="blue">Godown</Badge>
                        </span>
                      )}
                      {r.note && <span className="block text-xs text-slate-500">{r.note}</span>}
                    </td>
                    <td className="text-right tabular-nums">{qty(r.quantity, r.unit)}</td>
                    <td>{DISPOSAL_REASON_LABEL[r.reason]}</td>
                    <td className="text-right tabular-nums text-red-600">{rupees(r.value)}</td>
                    <td className="text-slate-600">{r.byName}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        )}
      </Card>
    </div>
  );
}
