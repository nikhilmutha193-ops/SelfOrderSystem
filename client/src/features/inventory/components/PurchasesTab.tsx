import { useState } from "react";

import type { PurchaseRecord, StockItem, Vendor } from "../../../lib/types";
import { extractErrorMessage } from "../../../shared/api/client";
import { DATE, MONEY, sheet } from "../../../shared/export/excel";
import { confirmDialog } from "../../../shared/ui/confirm";
import { ExcelButton } from "../../../shared/ui/ExcelButton";
import { Badge, Button, Card, ErrorText, Input, Select, TableWrap } from "../../../shared/ui/ui";
import { useMediaQuery } from "../../../shared/useMediaQuery";
import { daysAgo, isoDate, matchesSearch, purchaseWord, rupees, STORE_LABEL } from "../format";
import {
  useCreatePurchase,
  useCreateVendor,
  useDeletePurchase,
  useGodownAccess,
  useGodownOn,
  useInventorySettings,
  usePurchases,
  useStockItems,
  useVendors,
} from "../queries";

const NO_ITEMS: StockItem[] = [];
const NO_VENDORS: Vendor[] = [];
const NO_PURCHASES: PurchaseRecord[] = [];

interface Line {
  stockItemId: string;
  quantity: string;
  unitPrice: string;
}

const itemsText = (p: PurchaseRecord) => p.lines.map((l) => `${l.name} ${l.quantity} ${l.purchaseUnit}`).join(", ");

function VendorForm({ onDone }: { onDone: (vendor: Vendor) => void }) {
  const create = useCreateVendor();
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [gstin, setGstin] = useState("");
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="flex flex-wrap items-end gap-2 rounded-md bg-slate-50 p-3">
      <Input
        id="vendor-name"
        className="!w-48"
        placeholder="Vendor name"
        value={name}
        onChange={(e) => setName(e.target.value)}
      />
      <Input className="!w-36" placeholder="Phone" value={phone} onChange={(e) => setPhone(e.target.value)} />
      <Input
        className="!w-48"
        placeholder="GSTIN (optional)"
        value={gstin}
        onChange={(e) => setGstin(e.target.value)}
      />
      <Button
        type="button"
        disabled={create.isPending || !name.trim()}
        onClick={async () => {
          setError(null);
          try {
            onDone(await create.mutateAsync({ name: name.trim(), phone, gstin }));
          } catch (err) {
            setError(extractErrorMessage(err));
          }
        }}
      >
        Save vendor
      </Button>
      <div className="w-full">
        <ErrorText>{error}</ErrorText>
      </div>
    </div>
  );
}

export function PurchasesTab({ canEdit, search = "" }: { canEdit: boolean; search?: string }) {
  const items = (useStockItems().data ?? NO_ITEMS).filter((i) => i.isActive);
  const vendors = useVendors().data ?? NO_VENDORS;
  const create = useCreatePurchase();
  const godownOn = useGodownOn();
  const seesGodown = useGodownAccess() !== "none";
  // While a godown is kept, the server puts every purchase into it (the kitchen is stocked by moving stock over).
  const buysIntoGodown = useInventorySettings().data?.godown ?? false;
  const wide = useMediaQuery("(min-width: 768px)");
  const del = useDeletePurchase();
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [from, setFrom] = useState(daysAgo(6));
  const [to, setTo] = useState(isoDate(new Date()));
  const register = usePurchases({ from, to });
  // The search finds a bill by its vendor, invoice number or any item on it; the register keeps the whole bill.
  const searching = search.trim() !== "";
  const purchases = (register.data?.purchases ?? NO_PURCHASES).filter(
    (p) => !searching || matchesSearch(search, p.vendorName, p.invoiceRef, ...p.lines.map((l) => l.name))
  );
  const purchasesTotal = searching ? purchases.reduce((sum, p) => sum + p.total, 0) : (register.data?.total ?? 0);

  const [vendorId, setVendorId] = useState("");
  const [addingVendor, setAddingVendor] = useState(false);
  const [invoiceRef, setInvoiceRef] = useState("");
  const [purchasedOn, setPurchasedOn] = useState(isoDate(new Date()));
  const [lines, setLines] = useState<Line[]>([{ stockItemId: "", quantity: "", unitPrice: "" }]);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);

  async function removePurchase(p: PurchaseRecord) {
    setDeleteError(null);
    const ok = await confirmDialog({
      title: "Delete this purchase?",
      message: `${p.vendorName || "No vendor"}${p.invoiceRef ? ` · ${p.invoiceRef}` : ""} · ${rupees(p.total)} (${itemsText(p)}). The stock it added is taken back out of ${seesGodown ? `the ${p.store === "godown" ? "godown" : "kitchen"}` : "stock"} and the entry is removed from the register. This can't be undone.`,
      confirmLabel: "Delete purchase",
    });
    if (!ok) return;
    try {
      await del.mutateAsync(p._id);
    } catch (err) {
      setDeleteError(extractErrorMessage(err));
    }
  }

  const itemOf = (id: string) => items.find((i) => i._id === id);
  const amount = (l: Line) => (Number(l.quantity) || 0) * (Number(l.unitPrice) || 0);
  const total = lines.reduce((s, l) => s + amount(l), 0);
  const update = (i: number, patch: Partial<Line>) =>
    setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSaved(null);
    try {
      const created = await create.mutateAsync({
        vendorId: vendorId || undefined,
        invoiceRef: invoiceRef.trim() || undefined,
        purchasedOn,
        lines: lines
          .filter((l) => l.stockItemId)
          .map((l) => ({
            stockItemId: l.stockItemId,
            quantity: Number(l.quantity),
            unitPrice: Number(l.unitPrice),
          })),
      });
      setSaved(
        `Purchase saved: ${rupees(created.total)}${created.store === "godown" ? " · into the godown" : ""}`
      );
      setLines([{ stockItemId: "", quantity: "", unitPrice: "" }]);
      setInvoiceRef("");
    } catch (err) {
      setError(extractErrorMessage(err));
    }
  }

  return (
    <div className="flex flex-col gap-4">
      {canEdit && (
        <Card>
          <h2 className={`${buysIntoGodown ? "mb-1" : "mb-4"} text-base font-semibold text-slate-900`}>Record a purchase</h2>
          {buysIntoGodown && (
            <p className="mb-4 text-sm text-slate-500" data-testid="purchase-into-godown">
              {seesGodown
                ? "Purchases go into the godown. Move what the kitchen needs over from the Godown tab."
                : "Purchases go into the godown, which someone else looks after. Ask them to move what the kitchen needs."}
            </p>
          )}
          <form className="flex flex-col gap-3" onSubmit={submit}>
            <div className="flex flex-wrap items-end gap-3">
              <label className="text-sm font-medium text-slate-700">
                Vendor
                <Select
                  id="purchase-vendor"
                  className="mt-1 !w-52"
                  value={vendorId}
                  onChange={(e) => setVendorId(e.target.value)}
                >
                  <option value="">No vendor</option>
                  {vendors.map((v) => (
                    <option key={v._id} value={v._id}>
                      {v.name}
                    </option>
                  ))}
                </Select>
              </label>
              <Button type="button" variant="secondary" onClick={() => setAddingVendor((v) => !v)}>
                {addingVendor ? "Close" : "New vendor"}
              </Button>
              <label className="text-sm font-medium text-slate-700">
                Invoice no.
                <Input
                  id="purchase-ref"
                  className="mt-1 !w-40"
                  value={invoiceRef}
                  onChange={(e) => setInvoiceRef(e.target.value)}
                />
              </label>
              <label className="text-sm font-medium text-slate-700">
                Date
                <Input
                  id="purchase-date"
                  className="mt-1 !w-44"
                  type="date"
                  value={purchasedOn}
                  onChange={(e) => setPurchasedOn(e.target.value)}
                />
              </label>
            </div>
            {addingVendor && (
              <VendorForm
                onDone={(vendor) => {
                  setVendorId(vendor._id);
                  setAddingVendor(false);
                }}
              />
            )}
            {lines.map((line, i) => {
              const item = itemOf(line.stockItemId);
              const per = item ? purchaseWord(item) : "unit";
              return (
                <div key={i} className="flex flex-wrap items-center gap-2" data-testid="purchase-line">
                  <Select
                    aria-label="Stock item"
                    className="!w-52"
                    value={line.stockItemId}
                    onChange={(e) => update(i, { stockItemId: e.target.value })}
                  >
                    <option value="">Choose item</option>
                    {items.map((it) => (
                      <option key={it._id} value={it._id}>
                        {it.name}
                      </option>
                    ))}
                  </Select>
                  <Input
                    aria-label="Quantity"
                    className="!w-24"
                    type="number"
                    min={0}
                    step="any"
                    placeholder="Qty"
                    value={line.quantity}
                    onChange={(e) => update(i, { quantity: e.target.value })}
                  />
                  <span className="w-10 text-sm text-slate-500">{per}</span>
                  <Input
                    aria-label="Price"
                    className="!w-28"
                    type="number"
                    min={0}
                    step="any"
                    placeholder={`₹ per ${per}`}
                    value={line.unitPrice}
                    onChange={(e) => update(i, { unitPrice: e.target.value })}
                  />
                  <span className="w-24 text-right text-sm tabular-nums">{rupees(amount(line))}</span>
                  {lines.length > 1 && (
                    <button
                      type="button"
                      className="text-xs text-red-600"
                      onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))}
                    >
                      Remove
                    </button>
                  )}
                </div>
              );
            })}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <Button
                type="button"
                variant="secondary"
                onClick={() => setLines((ls) => [...ls, { stockItemId: "", quantity: "", unitPrice: "" }])}
              >
                Add line
              </Button>
              <span className="text-base font-bold tabular-nums">Total {rupees(total)}</span>
            </div>
            <ErrorText>{error}</ErrorText>
            {saved && (
              <p className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-sm text-emerald-800">
                {saved}
              </p>
            )}
            <div>
              <Button type="submit" disabled={create.isPending || !lines.some((l) => l.stockItemId)}>
                Save purchase
              </Button>
            </div>
          </form>
        </Card>
      )}

      <Card>
        <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
          <h2 className="text-base font-semibold text-slate-900">Purchase register</h2>
          <div className="flex flex-wrap items-end gap-2">
            <ExcelButton
              fileName={`purchases-${from}-to-${to}`}
              disabled={purchases.length === 0}
              sheets={() => [
                sheet({
                  name: "Purchases",
                  rows: purchases.flatMap((p) => p.lines.map((line) => ({ p, line }))),
                  columns: [
                    {
                      header: "Date",
                      value: ({ p }) => new Date(p.purchasedAt),
                      format: DATE,
                      width: 12,
                    },
                    {
                      header: "Vendor",
                      value: ({ p }) => p.vendorName,
                      width: 22,
                    },
                    {
                      header: "Invoice",
                      value: ({ p }) => p.invoiceRef,
                      width: 16,
                    },
                    ...(godownOn
                      ? [{ header: "Put in", value: ({ p }: { p: PurchaseRecord }) => STORE_LABEL[p.store ?? "kitchen"], width: 10 }]
                      : []),
                    {
                      header: "Item",
                      value: ({ line }) => line.name,
                      width: 24,
                    },
                    { header: "Quantity", value: ({ line }) => line.quantity },
                    { header: "Unit", value: ({ line }) => line.purchaseUnit },
                    {
                      header: "Rate",
                      value: ({ line }) => line.unitPrice,
                      format: MONEY,
                    },
                    {
                      header: "Amount",
                      value: ({ line }) => line.amount,
                      format: MONEY,
                    },
                    {
                      header: "Bill total",
                      value: ({ p }) => p.total,
                      format: MONEY,
                      width: 12,
                    },
                  ],
                }),
              ]}
            />
            <Input
              aria-label="From"
              type="date"
              className="!w-40"
              value={from}
              onChange={(e) => setFrom(e.target.value)}
            />
            <Input aria-label="To" type="date" className="!w-40" value={to} onChange={(e) => setTo(e.target.value)} />
          </div>
        </div>
        <ErrorText>{register.error ? extractErrorMessage(register.error) : null}</ErrorText>
        <ErrorText>{deleteError}</ErrorText>
        {!wide ? (
          <ul className="flex flex-col gap-2">
            {purchases.map((p) => (
              <li key={p._id} className="rounded-lg border border-slate-200 p-3 text-sm" data-purchase={p.invoiceRef || p.vendorName}>
                <div className="flex items-start justify-between gap-3">
                  <span className="font-medium text-slate-800">
                    {p.vendorName || "No vendor"}
                    {p.store === "godown" && (
                      <span className="ml-1.5 align-middle">
                        <Badge tone="blue">Godown</Badge>
                      </span>
                    )}
                  </span>
                  <span className="whitespace-nowrap font-medium tabular-nums">{rupees(p.total)}</span>
                </div>
                <p className="mt-0.5 text-xs text-slate-500">
                  {new Date(p.purchasedAt).toLocaleDateString()}
                  {p.invoiceRef && ` · Invoice ${p.invoiceRef}`}
                </p>
                <p className="mt-1 text-xs text-slate-600">{itemsText(p)}</p>
                {canEdit && (
                  <div className="mt-2 flex justify-end border-t border-slate-100 pt-2">
                    <button
                      type="button"
                      className="rounded-md px-2 py-1 text-sm font-medium text-red-600 transition-colors hover:bg-red-50"
                      disabled={del.isPending}
                      onClick={() => void removePurchase(p)}
                    >
                      Delete
                    </button>
                  </div>
                )}
              </li>
            ))}
            {purchases.length === 0 && (
              <li className="py-10 text-center text-sm text-slate-500">
                {searching && (register.data?.purchases.length ?? 0) > 0
                  ? `No purchases in these dates match "${search.trim()}"`
                  : "No purchases in these dates"}
              </li>
            )}
            {register.data && purchases.length > 0 && (
              <li className="flex justify-between px-1 pt-1 text-sm font-semibold">
                <span>Total</span>
                <span className="tabular-nums">{rupees(purchasesTotal)}</span>
              </li>
            )}
          </ul>
        ) : (
          <TableWrap>
            <table className="w-full min-w-[40rem] text-sm">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Vendor</th>
                  <th>Invoice</th>
                  <th>Items</th>
                  <th className="text-right">Total</th>
                  {canEdit && <th className="pb-2" />}
                </tr>
              </thead>
              <tbody>
                {purchases.map((p) => (
                  <tr key={p._id} className="border-t border-slate-100 align-top" data-purchase={p.invoiceRef || p.vendorName}>
                    <td className="whitespace-nowrap">{new Date(p.purchasedAt).toLocaleDateString()}</td>
                    <td>
                      {p.vendorName || "-"}
                      {p.store === "godown" && (
                        <span className="ml-1.5 align-middle">
                          <Badge tone="blue">Godown</Badge>
                        </span>
                      )}
                    </td>
                    <td>{p.invoiceRef || "-"}</td>
                    <td className="text-xs text-slate-600">{itemsText(p)}</td>
                    <td className="text-right tabular-nums">{rupees(p.total)}</td>
                    {canEdit && (
                      <td className="text-right">
                        <button
                          type="button"
                          className="rounded-md px-2 py-1 text-xs font-medium text-red-600 transition-colors hover:bg-red-50"
                          disabled={del.isPending}
                          onClick={() => void removePurchase(p)}
                        >
                          Delete
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
                {purchases.length === 0 && (
                  <tr>
                    <td colSpan={canEdit ? 6 : 5} className="py-10 text-center text-sm text-slate-500">
                      {searching && (register.data?.purchases.length ?? 0) > 0
                        ? `No purchases in these dates match "${search.trim()}"`
                        : "No purchases in these dates"}
                    </td>
                  </tr>
                )}
              </tbody>
              {register.data && purchases.length > 0 && (
                <tfoot>
                  <tr className="border-t border-slate-200 font-semibold">
                    <td colSpan={4} className="py-2">
                      Total
                    </td>
                    <td className="text-right tabular-nums">{rupees(purchasesTotal)}</td>
                    {canEdit && <td />}
                  </tr>
                </tfoot>
              )}
            </table>
          </TableWrap>
        )}
      </Card>
    </div>
  );
}
