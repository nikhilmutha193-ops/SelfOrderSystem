import { useEffect, useState } from "react";

import type { DisposableRule, StockItem } from "../../../lib/types";
import { extractErrorMessage } from "../../../shared/api/client";
import { Button, Card, ErrorText, Input, Select } from "../../../shared/ui/ui";
import { useDisposableRules, useSaveDisposableRules, useStockItems } from "../queries";

const NO_ITEMS: StockItem[] = [];
const NO_RULES: DisposableRule[] = [];
const ORDER_TYPES: { value: DisposableRule["orderTypes"][number]; label: string }[] = [
  { value: "dine-in", label: "Dine-in" },
  { value: "takeaway", label: "Takeaway" },
  { value: "delivery", label: "Delivery" },
];

/**
 * How many plates, cups and cutlery an order uses. The stock comes off by itself when the KOT is sent: so many per dish,
 * or so many once per order, for the order types chosen (a dish marked Pack counts as takeaway).
 */
export function DisposableRules({ canEdit }: { canEdit: boolean }) {
  const items = (useStockItems().data ?? NO_ITEMS).filter((i) => i.category === "disposable" && i.isActive);
  const saved = useDisposableRules();
  const save = useSaveDisposableRules();
  const [rules, setRules] = useState<DisposableRule[]>(NO_RULES);
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    if (saved.data && !dirty) setRules(saved.data.rules);
  }, [saved.data, dirty]);

  const change = (next: DisposableRule[]) => {
    setRules(next);
    setDirty(true);
    setMessage(null);
  };
  const update = (index: number, patch: Partial<DisposableRule>) =>
    change(rules.map((r, i) => (i === index ? { ...r, ...patch } : r)));

  async function submit() {
    setError(null);
    try {
      const result = await save.mutateAsync(rules);
      setRules(result.rules);
      setDirty(false);
      setMessage("Saved");
    } catch (err) {
      setError(extractErrorMessage(err));
    }
  }

  return (
    <Card>
      <h2 className="mb-1 text-base font-semibold text-slate-900">What an order uses</h2>
      <p className="mb-3 text-sm text-slate-500">
        Tell the system how many of each disposable item an order uses, and the stock comes off by itself when the KOT is
        sent. For example, takeaway: 1 plate and 1 cutlery set for each dish, or 1 carry bag for each order.
      </p>
      {items.length === 0 ? (
        <p className="text-sm text-slate-400">Add your disposable items above first.</p>
      ) : (
        <div className="flex flex-col gap-3">
          {rules.map((rule, i) => (
            <div key={i} className="grid gap-2 rounded-lg border border-slate-200 p-3 sm:grid-cols-[1.4fr_1fr_6rem_auto]">
              <label className="text-xs font-medium text-slate-600">
                Item
                <Select
                  className="mt-1"
                  disabled={!canEdit}
                  value={rule.stockItemId}
                  onChange={(e) => update(i, { stockItemId: e.target.value })}
                >
                  <option value="">Choose an item</option>
                  {items.map((it) => (
                    <option key={it._id} value={it._id}>
                      {it.name}
                    </option>
                  ))}
                </Select>
              </label>
              <label className="text-xs font-medium text-slate-600">
                Counted
                <Select
                  className="mt-1"
                  disabled={!canEdit}
                  value={rule.per}
                  onChange={(e) => update(i, { per: e.target.value as DisposableRule["per"] })}
                >
                  <option value="dish">For each dish sent</option>
                  <option value="order">Once for each order</option>
                </Select>
              </label>
              <label className="text-xs font-medium text-slate-600">
                How many
                <Input
                  className="mt-1"
                  type="number"
                  min={0}
                  step="any"
                  disabled={!canEdit}
                  value={rule.quantity}
                  onChange={(e) => update(i, { quantity: Number(e.target.value) })}
                />
              </label>
              {canEdit && (
                <div className="flex items-end">
                  <Button type="button" variant="ghost" onClick={() => change(rules.filter((_, j) => j !== i))}>
                    Remove
                  </Button>
                </div>
              )}
              <div className="flex flex-wrap items-center gap-4 text-sm text-slate-700 sm:col-span-4">
                <span className="text-xs font-medium text-slate-600">For</span>
                {ORDER_TYPES.map((t) => (
                  <label key={t.value} className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      disabled={!canEdit}
                      checked={rule.orderTypes.includes(t.value)}
                      onChange={(e) =>
                        update(i, {
                          orderTypes: e.target.checked
                            ? [...rule.orderTypes, t.value]
                            : rule.orderTypes.filter((x) => x !== t.value),
                        })
                      }
                    />
                    {t.label}
                  </label>
                ))}
              </div>
            </div>
          ))}
          {canEdit && (
            <div className="flex flex-wrap items-center gap-3">
              <Button
                type="button"
                variant="secondary"
                disabled={rules.length >= 20}
                onClick={() =>
                  change([...rules, { stockItemId: items[0]._id, orderTypes: ["takeaway"], per: "dish", quantity: 1 }])
                }
              >
                Add a rule
              </Button>
              <Button type="button" loading={save.isPending} disabled={!dirty} onClick={() => void submit()}>
                Save rules
              </Button>
              {message && <span className="text-sm text-emerald-700">{message}</span>}
            </div>
          )}
          <ErrorText>{error}</ErrorText>
        </div>
      )}
    </Card>
  );
}
