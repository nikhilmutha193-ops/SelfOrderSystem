import { useState } from "react";

import type { StockCategory, StockItem, StockItemInput, StockStore, StockUnit } from "../../../lib/types";
import { extractErrorMessage } from "../../../shared/api/client";
import { confirmDialog } from "../../../shared/ui/confirm";
import { Download, FileUp, RefreshCw } from "lucide-react";

import { Badge, Button, Card, ErrorText, Input, Select, Switch, TableWrap } from "../../../shared/ui/ui";
import {
  inPurchaseUnits,
  matchesSearch,
  MOVEMENT_LABEL,
  purchaseWord,
  qty,
  rupees,
  STOCK_UNIT_OPTIONS,
  unitShort,
} from "../format";
import {
  useCreateCount,
  useCreatePurchase,
  useCreateStockItem,
  useDeleteStockItem,
  useGodownAccess,
  useGodownOn,
  useInventorySettings,
  useLedger,
  useMoveStock,
  useSaveInventorySettings,
  useStockItems,
  useUpdateStockItem,
} from "../queries";
import { downloadCurrentStock } from "../stockExport";
import { downloadStockSample } from "../stockSample";
import { StockImportDialog } from "./StockImportDialog";
import { SyncStockDialog } from "./SyncStockDialog";

const NO_ITEMS: StockItem[] = [];
const BLANK: StockItemInput = {
  name: "",
  unit: "g",
  purchaseUnit: "kg",
  purchaseFactor: 1000,
  reorderLevel: 0,
  isActive: true,
};
/** The tab each category is listed on, for the "Added to ..." note and the button that opens it. */
const CATEGORY_TAB: Record<StockCategory, { tab: "stock" | "vegetables" | "disposal"; label: string }> = {
  ingredient: { tab: "stock", label: "Stock" },
  vegetable: { tab: "vegetables", label: "Vegetables" },
  disposable: { tab: "disposal", label: "Disposables" },
};
/** What a new item of each category is usually counted in, so picking the category also picks a sensible unit. */
const CATEGORY_UNIT: Record<StockCategory, StockUnit> = { ingredient: "g", vegetable: "kg", disposable: "pcs" };
const UNIT_PRESETS = Object.fromEntries(
  STOCK_UNIT_OPTIONS.map((u) => [u.value, { purchaseUnit: u.purchaseUnit, purchaseFactor: u.purchaseFactor }])
) as Record<StockUnit, Pick<StockItemInput, "purchaseUnit" | "purchaseFactor">>;

function ItemForm({
  initial,
  saving,
  onSave,
  onCancel,
  showCategory = false,
  isNew = false,
}: {
  initial: StockItemInput;
  saving: boolean;
  onSave: (input: StockItemInput) => void;
  onCancel?: () => void;
  /** Offer the category (Stock, Vegetables or Disposables), which decides the tab the item is listed on. */
  showCategory?: boolean;
  /** A new item: choosing a category also picks the unit that category usually uses (unless it was changed already). */
  isNew?: boolean;
}) {
  const [form, setForm] = useState(initial);
  // Most items fit the g→kg / ml→L presets fine, so the purchase-unit conversion stays tucked
  // away unless someone actually needs to change it - one less thing to fill in for every dish.
  const [advanced, setAdvanced] = useState(
    () =>
      initial.purchaseUnit !== UNIT_PRESETS[initial.unit].purchaseUnit ||
      initial.purchaseFactor !== UNIT_PRESETS[initial.unit].purchaseFactor
  );
  const set = (patch: Partial<StockItemInput>) => setForm((f) => ({ ...f, ...patch }));
  return (
    <form
      className="grid gap-3 sm:grid-cols-3"
      onSubmit={(e) => {
        e.preventDefault();
        onSave(form);
      }}
    >
      <label className="text-sm font-medium text-slate-700">
        Name
        <Input id="stock-name" className="mt-1" value={form.name} onChange={(e) => set({ name: e.target.value })} />
      </label>
      <label className="text-sm font-medium text-slate-700">
        Counted in
        <Select
          id="stock-unit"
          className="mt-1"
          value={form.unit}
          onChange={(e) => {
            const unit = e.target.value as StockUnit;
            set({ unit, ...UNIT_PRESETS[unit] });
          }}
        >
          {(["Weight", "Volume", "Count"] as const).map((group) => (
            <optgroup key={group} label={group}>
              {STOCK_UNIT_OPTIONS.filter((u) => u.group === group).map((u) => (
                <option key={u.value} value={u.value}>
                  {u.label}
                </option>
              ))}
            </optgroup>
          ))}
        </Select>
      </label>
      <label className="text-sm font-medium text-slate-700">
        Alert below ({unitShort(form.unit)})
        <Input
          id="stock-reorder"
          className="mt-1"
          type="number"
          min={0}
          value={form.reorderLevel}
          onChange={(e) => set({ reorderLevel: Number(e.target.value) || 0 })}
        />
      </label>
      {showCategory && (
        <label className="text-sm font-medium text-slate-700">
          Category
          <Select
            id="stock-category"
            className="mt-1"
            value={form.category ?? "ingredient"}
            onChange={(e) => {
              const next = e.target.value as StockCategory;
              const before = form.category ?? "ingredient";
              // A new item that is still counted the way its old category usually is switches to the new one's usual unit.
              if (isNew && form.unit === CATEGORY_UNIT[before]) {
                const unit = CATEGORY_UNIT[next];
                set({ category: next, unit, ...UNIT_PRESETS[unit] });
              } else {
                set({ category: next });
              }
            }}
          >
            <option value="ingredient">Ingredient (Stock tab)</option>
            <option value="vegetable">Vegetable (Vegetables tab)</option>
            <option value="disposable">Disposable (Disposables tab)</option>
          </Select>
        </label>
      )}
      {advanced ? (
        <>
          <label className="text-sm font-medium text-slate-700">
            Bought in
            <Input
              id="stock-purchase-unit"
              className="mt-1"
              placeholder="kg, L, tray"
              value={form.purchaseUnit}
              onChange={(e) => set({ purchaseUnit: e.target.value })}
            />
          </label>
          <label className="text-sm font-medium text-slate-700">
            {unitShort(form.unit)} per {form.purchaseUnit || "unit"}
            <Input
              id="stock-factor"
              className="mt-1"
              type="number"
              min={1}
              value={form.purchaseFactor}
              onChange={(e) => set({ purchaseFactor: Number(e.target.value) || 1 })}
            />
          </label>
        </>
      ) : (
        <p className="self-end pb-2 text-xs text-slate-500 sm:col-span-1">
          Bought in {form.purchaseUnit || "unit"} ({form.purchaseFactor} {unitShort(form.unit)} each) ·{" "}
          <button
            type="button"
            className="font-medium text-orange-600 hover:underline"
            onClick={() => setAdvanced(true)}
          >
            Change
          </button>
        </p>
      )}
      <div className="flex items-center gap-2 sm:col-span-3">
        <Button type="submit" disabled={saving || !form.name.trim()}>
          Save item
        </Button>
        {onCancel && (
          <Button type="button" variant="secondary" onClick={onCancel}>
            Cancel
          </Button>
        )}
        <label className="ml-2 flex items-center gap-2 text-sm text-slate-700">
          <Switch id="stock-active" checked={form.isActive} onChange={(v) => set({ isActive: v })} />
          Active
        </label>
      </div>
    </form>
  );
}

/**
 * One form for every routine stock correction - no more choosing between "opening", "wastage"
 * and "adjustment" up front. Staff just say what's actually on the shelf; for a brand-new item
 * with nothing on hand yet, an optional cost field appears so the first stock-in also sets the
 * average cost (that's what "opening" used to be for). Everything else posts through the same
 * count endpoint the bulk stock-take uses, so the ledger still records it as a real adjustment.
 */
export function UpdateStockForm({
  item,
  store = "kitchen",
  onDone,
}: {
  item: StockItem;
  /** The godown is corrected with an adjustment; the kitchen goes through a stock count, as always. */
  store?: StockStore;
  onDone: () => void;
}) {
  const move = useMoveStock();
  const count = useCreateCount();
  const godown = store === "godown";
  const current = godown ? item.godownOnHand : item.onHand;
  const isFirstStock = current === 0;
  const [amount, setAmount] = useState(String(current));
  const [cost, setCost] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const unitWord = purchaseWord(item);
  const pending = move.isPending || count.isPending;

  return (
    <form
      className="flex flex-wrap items-end gap-2 rounded-md bg-slate-50 p-3"
      onSubmit={async (e) => {
        e.preventDefault();
        setError(null);
        try {
          if (isFirstStock && cost !== "") {
            await move.mutateAsync({
              stockItemId: item._id,
              type: "opening",
              quantity: Number(amount),
              unitCost: Number(cost) / item.purchaseFactor,
              store,
            });
          } else if (godown) {
            const difference = Number(amount) - current;
            if (difference !== 0) {
              await move.mutateAsync({
                stockItemId: item._id,
                type: "adjustment",
                quantity: difference,
                store,
                note: note.trim() || "Godown stock update",
              });
            }
          } else {
            await count.mutateAsync({
              note: note.trim() || undefined,
              lines: [{ stockItemId: item._id, counted: Number(amount) }],
            });
          }
          onDone();
        } catch (err) {
          setError(extractErrorMessage(err));
        }
      }}
    >
      <label className="text-sm font-medium text-slate-700">
        {godown ? "Now in the godown" : "Now on hand"} ({unitShort(item.unit)})
        <Input
          id="update-amount"
          className="mt-1 !w-40"
          type="number"
          min={0}
          step="any"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
        />
      </label>
      {isFirstStock && (
        <label className="text-sm font-medium text-slate-700">
          Cost per {unitWord} (₹, optional)
          <Input
            id="update-cost"
            className="mt-1 !w-40"
            type="number"
            min={0}
            step="any"
            value={cost}
            onChange={(e) => setCost(e.target.value)}
          />
        </label>
      )}
      <label className="min-w-[12rem] flex-1 text-sm font-medium text-slate-700">
        Note (optional)
        <Input
          id="update-note"
          className="mt-1"
          placeholder="e.g. some spoiled, found extra, restocked"
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      </label>
      <Button type="submit" disabled={pending || amount === ""}>
        Update stock
      </Button>
      <Button type="button" variant="secondary" onClick={onDone}>
        Cancel
      </Button>
      <div className="w-full">
        <ErrorText>{error}</ErrorText>
      </div>
    </form>
  );
}

export function Ledger({ item }: { item: StockItem }) {
  const ledger = useLedger(item._id);
  return (
    <div className="max-h-72 overflow-y-auto rounded-md bg-slate-50 p-3">
      <table className="w-full text-xs">
        <thead>
          <tr>
            <th>When</th>
            <th>What</th>
            <th className="text-right">Change</th>
            <th>Note</th>
          </tr>
        </thead>
        <tbody>
          {(ledger.data?.movements ?? []).map((m) => (
            <tr key={m._id} className="border-t border-slate-200">
              <td className="whitespace-nowrap">
                {new Date(m.createdAt).toLocaleString([], {
                  dateStyle: "short",
                  timeStyle: "short",
                })}
              </td>
              <td>
                {m.type === "transfer"
                  ? `Moved ${m.quantity < 0 ? "out of" : "into"} the ${m.store === "godown" ? "godown" : "kitchen"}`
                  : `${MOVEMENT_LABEL[m.type]}${m.store === "godown" ? " (godown)" : ""}`}
              </td>
              <td className={`py-1 text-right tabular-nums ${m.quantity < 0 ? "text-red-700" : "text-green-700"}`}>
                {m.quantity > 0 ? "+" : ""}
                {qty(m.quantity, item.unit)}
              </td>
              <td className="text-slate-600">
                {m.note}
                {m.byName && <span className="text-slate-400"> · {m.byName}</span>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {ledger.data?.movements.length === 0 && <p className="text-xs text-slate-500">No movements yet.</p>}
    </div>
  );
}

/** Stock bought: how many came in and what each cost, so the average cost (and the Purchases list) stays right. */
export function BuyStockForm({
  item,
  store,
  onDone,
}: {
  item: StockItem;
  /** Where the goods are put. Left out, the server decides: the godown when one is kept, else the kitchen. */
  store?: StockStore;
  onDone: () => void;
}) {
  const buy = useCreatePurchase();
  // Left to the server, a purchase goes into the godown when one is kept: say so, as the shelf count won't change.
  const godownKept = useInventorySettings().data?.godown ?? false;
  const hintGodown = store === undefined && godownKept;
  const seesGodown = useGodownAccess() !== "none";
  const unitWord = purchaseWord(item);
  const [quantity, setQuantity] = useState("");
  const [price, setPrice] = useState(item.avgCost > 0 ? String(item.avgCost * item.purchaseFactor) : "");
  const [error, setError] = useState<string | null>(null);
  const total = Number(quantity) > 0 && Number(price) >= 0 ? Number(quantity) * Number(price) : 0;
  return (
    <form
      className="flex flex-wrap items-end gap-2 rounded-md bg-slate-50 p-3"
      onSubmit={async (e) => {
        e.preventDefault();
        setError(null);
        if (!(Number(quantity) > 0)) return setError("Enter how many came in");
        if (price === "" || !(Number(price) >= 0)) return setError("Enter the price of one " + unitWord);
        try {
          await buy.mutateAsync({
            ...(store && { store }),
            lines: [{ stockItemId: item._id, quantity: Number(quantity), unitPrice: Number(price) }],
          });
          onDone();
        } catch (err) {
          setError(extractErrorMessage(err));
        }
      }}
    >
      <label className="text-sm font-medium text-slate-700">
        Bought ({unitWord})
        <Input
          className="mt-1 !w-36"
          type="number"
          min={0}
          step="any"
          autoFocus
          value={quantity}
          onChange={(e) => setQuantity(e.target.value)}
        />
      </label>
      <label className="text-sm font-medium text-slate-700">
        Price of one {unitWord} (₹)
        <Input
          className="mt-1 !w-40"
          type="number"
          min={0}
          step="any"
          value={price}
          onChange={(e) => setPrice(e.target.value)}
        />
      </label>
      {total > 0 && <span className="pb-2 text-sm text-slate-600">Total {rupees(total)}</span>}
      <Button type="submit" loading={buy.isPending}>
        Add stock
      </Button>
      <Button type="button" variant="secondary" onClick={onDone}>
        Cancel
      </Button>
      {hintGodown && (
        <p className="w-full text-xs text-slate-500">
          {seesGodown
            ? "This goes into the godown. Move it to the kitchen from the Godown tab."
            : "This goes into the godown, which someone else looks after. Ask them to move what the kitchen needs."}
        </p>
      )}
      <div className="w-full">
        <ErrorText>{error}</ErrorText>
      </div>
    </form>
  );
}

/** The dishes that use a stock item, with how much one portion takes. */
function DishesUsing({ item }: { item: StockItem }) {
  const rows = item.usedIn ?? [];
  return (
    <div className="rounded-md bg-slate-50 p-3">
      <p className="mb-2 text-sm font-medium text-slate-700">Dishes that use {item.name}</p>
      <ul className="divide-y divide-slate-200 text-sm">
        {rows.map((u, i) => (
          <li key={`${u.foodItemId}-${i}`} className="flex flex-wrap items-center justify-between gap-2 py-1.5">
            <span>
              {u.name}
              {u.modifier && <span className="text-slate-500"> (when {u.modifier} is chosen)</span>}
              {u.key && <Badge tone="blue">Key</Badge>} {!u.isActive && <Badge tone="gray">Dish off</Badge>}
            </span>
            <span className="tabular-nums text-slate-600">{qty(u.quantity, item.unit)} per portion</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Quick starts on the Disposables tab: the usual things a restaurant hands out and throws away. */
const DISPOSABLE_PRESETS = ["Plate", "Plastic cup", "Cutlery set", "Spoon", "Paper napkin", "Carry bag"];

/** Quick starts on the Vegetables tab: the vegetables and herbs a kitchen buys most, with how each is usually counted. */
const VEGETABLE_PRESETS: { name: string; unit: StockUnit }[] = [
  { name: "Onion", unit: "kg" },
  { name: "Tomato", unit: "kg" },
  { name: "Potato", unit: "kg" },
  { name: "Green chilli", unit: "kg" },
  { name: "Ginger", unit: "kg" },
  { name: "Garlic", unit: "kg" },
  { name: "Capsicum", unit: "kg" },
  { name: "Carrot", unit: "kg" },
  { name: "Cabbage", unit: "kg" },
  { name: "Cauliflower", unit: "kg" },
  { name: "Spinach", unit: "bunch" },
  { name: "Coriander", unit: "bunch" },
  { name: "Mint", unit: "bunch" },
  { name: "Lemon", unit: "pcs" },
];

export function StockTab({
  canEdit,
  category = "ingredient",
  search = "",
  onOpenTab,
}: {
  canEdit: boolean;
  /** Opens another Inventory tab (the note after adding an item to a different category offers it). */
  onOpenTab?: (tab: "stock" | "vegetables" | "disposal") => void;
  /** What the Inventory search box holds: only the matching items are listed (export and Sync stock keep every item). */
  search?: string;
  /** `disposable` lists only plates, cups and cutlery and `vegetable` only vegetables; the Stock tab lists the other ingredients. */
  category?: StockCategory;
}) {
  const disposables = category === "disposable";
  const vegetables = category === "vegetable";
  // The godown, the sold-out switch and the Excel import belong to the Stock tab; the other tabs are simpler lists.
  const stockTab = category === "ingredient";
  const items = useStockItems();
  const godownOn = useGodownOn();
  const godownAccess = useGodownAccess();
  const canEditGodown = canEdit && godownAccess === "edit";
  const settings = useInventorySettings();
  const saveSettings = useSaveInventorySettings();
  const create = useCreateStockItem();
  const update = useUpdateStockItem();
  const remove = useDeleteStockItem();
  const [adding, setAdding] = useState(false);
  const [importing, setImporting] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [open, setOpen] = useState<{
    id: string;
    panel: "update" | "history" | "dishes" | "buy";
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  // After an item is saved on another tab's category, say where it went (it is not in this list any more).
  const [movedTo, setMovedTo] = useState<{ name: string; category: StockCategory; verb: "Added" | "Moved" } | null>(null);
  const [showInactive, setShowInactive] = useState(false);
  const allItems = (items.data ?? NO_ITEMS).filter((i) => (i.category ?? "ingredient") === category);
  const inactiveCount = allItems.filter((i) => !i.isActive).length;
  const list = showInactive ? allItems : allItems.filter((i) => i.isActive);
  const lowCount = list.filter((i) => i.low).length;
  const shown = list.filter((i) => matchesSearch(search, i.name));
  const columns = godownOn ? 7 : 6;
  const worth = (i: StockItem) => i.value + i.godownValue;

  async function run(action: () => Promise<unknown>, after: () => void) {
    setError(null);
    try {
      await action();
      after();
    } catch (err) {
      setError(extractErrorMessage(err));
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <Card>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-sm text-slate-600">
              {shown.length === list.length ? list.length : `${shown.length} of ${list.length}`} items · stock value{" "}
              <span className="font-semibold">{rupees(list.reduce((s, i) => s + worth(i), 0))}</span>
              {lowCount > 0 && (
                <span className="ml-2 font-semibold text-red-600">
                  {lowCount} running low{godownOn ? " in the kitchen" : ""}
                </span>
              )}
            </p>
            {stockTab && (
            <div className="mt-3 flex items-center gap-3">
              <Switch
                id="auto-sold-out"
                disabled={!canEdit || saveSettings.isPending}
                checked={settings.data?.autoSoldOut ?? false}
                onChange={(v) =>
                  run(
                    () => saveSettings.mutateAsync({ autoSoldOut: v }),
                    () => {}
                  )
                }
              />
              <label htmlFor="auto-sold-out" className="text-sm text-slate-700">
                Mark dishes sold out when a key ingredient runs out
              </label>
            </div>
            )}
            {stockTab && godownAccess !== "none" && (
              <div className="mt-2 flex items-center gap-3" data-tour="godown-switch">
                <Switch
                  id="godown-on"
                  disabled={!canEditGodown || saveSettings.isPending}
                  checked={settings.data?.godown ?? false}
                  onChange={(v) =>
                    run(
                      () => saveSettings.mutateAsync({ godown: v }),
                      () => {}
                    )
                  }
                />
                <label htmlFor="godown-on" className="text-sm text-slate-700">
                  Keep a godown (backup store) for bulk stock
                </label>
              </div>
            )}
            {inactiveCount > 0 && (
              <label className="mt-2 flex items-center gap-2 text-sm text-slate-700">
                <input type="checkbox" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} />
                Show {inactiveCount} inactive item
                {inactiveCount === 1 ? "" : "s"}
              </label>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="secondary" icon={Download} onClick={() => void downloadCurrentStock(list, godownOn)}>
              Export Excel
            </Button>
            {stockTab && (
              <Button variant="secondary" icon={Download} onClick={() => void downloadStockSample()}>
                Sample Excel
              </Button>
            )}
            {canEdit && (
              <Button variant="secondary" icon={RefreshCw} onClick={() => setSyncing(true)}>
                Sync stock
              </Button>
            )}
            {canEdit && stockTab && (
              <Button variant="secondary" icon={FileUp} onClick={() => setImporting(true)}>
                Import Excel
              </Button>
            )}
            {canEdit && !adding && (
              <Button onClick={() => setAdding(true)}>
                {disposables ? "Add disposable item" : vegetables ? "Add vegetable" : "Add stock item"}
              </Button>
            )}
          </div>
        </div>
        <StockImportDialog open={importing} onClose={() => setImporting(false)} />
        <SyncStockDialog open={syncing} items={list} onClose={() => setSyncing(false)} />
        {canEdit && disposables && !adding && (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <span className="text-sm text-slate-500">Quick add:</span>
            {DISPOSABLE_PRESETS.filter((n) => !allItems.some((i) => i.name.toLowerCase() === n.toLowerCase())).map(
              (name) => (
                <Button
                  key={name}
                  size="sm"
                  variant="secondary"
                  disabled={create.isPending}
                  onClick={() =>
                    run(
                      () =>
                        create.mutateAsync({
                          ...BLANK,
                          name,
                          unit: "pcs",
                          purchaseUnit: "pcs",
                          purchaseFactor: 1,
                          category: "disposable",
                        }),
                      () => {}
                    )
                  }
                >
                  + {name}
                </Button>
              )
            )}
          </div>
        )}
        {canEdit && vegetables && !adding && (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <span className="text-sm text-slate-500">Quick add:</span>
            {VEGETABLE_PRESETS.filter((p) => !allItems.some((i) => i.name.toLowerCase() === p.name.toLowerCase())).map(
              (preset) => (
                <Button
                  key={preset.name}
                  size="sm"
                  variant="secondary"
                  disabled={create.isPending}
                  onClick={() =>
                    run(
                      () =>
                        create.mutateAsync({
                          ...BLANK,
                          name: preset.name,
                          unit: preset.unit,
                          ...UNIT_PRESETS[preset.unit],
                          category: "vegetable",
                        }),
                      () => {}
                    )
                  }
                >
                  + {preset.name}
                </Button>
              )
            )}
          </div>
        )}
        {adding && (
          <div className="mt-4">
            <ItemForm
              initial={
                disposables
                  ? { ...BLANK, unit: "pcs", purchaseUnit: "pcs", purchaseFactor: 1, category }
                  : vegetables
                    ? { ...BLANK, unit: "kg", ...UNIT_PRESETS.kg, category }
                    : BLANK
              }
              saving={create.isPending}
              onCancel={() => setAdding(false)}
              showCategory
              isNew
              onSave={(input) => {
                const chosen = input.category ?? category;
                run(
                  () => create.mutateAsync({ ...input, category: chosen }),
                  () => {
                    setAdding(false);
                    setMovedTo(chosen === category ? null : { name: input.name.trim(), category: chosen, verb: "Added" });
                  }
                );
              }}
            />
          </div>
        )}
        {movedTo && (
          <p role="status" className="mt-3 flex flex-wrap items-center gap-2 text-sm text-emerald-700">
            {movedTo.verb} {movedTo.name} to the {CATEGORY_TAB[movedTo.category].label} tab.
            {onOpenTab && (
              <button
                type="button"
                className="font-medium underline"
                onClick={() => onOpenTab(CATEGORY_TAB[movedTo.category].tab)}
              >
                Open {CATEGORY_TAB[movedTo.category].label}
              </button>
            )}
          </p>
        )}
      </Card>
      <ErrorText>{error ?? (items.error ? extractErrorMessage(items.error) : null)}</ErrorText>
      <Card>
        <TableWrap>
          <table className="w-full min-w-[44rem] text-sm">
            <thead>
              <tr>
                <th>Item</th>
                <th className="text-right">{godownOn ? "In kitchen" : "In stock"}</th>
                {godownOn && <th className="text-right">In godown</th>}
                <th className="text-right">Alert below</th>
                <th className="text-right">Avg cost</th>
                <th className="text-right">Value</th>
                <th className="pb-2" />
              </tr>
            </thead>
            <tbody>
              {shown.map((item) => (
                <StockRow
                  key={item._id}
                  item={item}
                  canEdit={canEdit}
                  godown={godownOn}
                  columns={columns}
                  editing={editing === item._id}
                  open={open?.id === item._id ? open.panel : null}
                  onOpen={(panel) =>
                    setOpen(panel && !(open?.id === item._id && open.panel === panel) ? { id: item._id, panel } : null)
                  }
                  onEdit={(on) => setEditing(on ? item._id : null)}
                  onSave={(input) =>
                    run(
                      () => update.mutateAsync({ id: item._id, input }),
                      () => {
                        setEditing(null);
                        const chosen = input.category ?? category;
                        setMovedTo(chosen === category ? null : { name: input.name.trim(), category: chosen, verb: "Moved" });
                      }
                    )
                  }
                  saving={update.isPending}
                  onDelete={async () => {
                    const ok = await confirmDialog({
                      title: `Delete ${item.name}?`,
                      message: "This can't be undone.",
                      confirmLabel: "Delete",
                    });
                    if (!ok) return;
                    run(
                      () => remove.mutateAsync(item._id),
                      () => {}
                    );
                  }}
                />
              ))}
              {list.length === 0 && (
                <tr>
                  <td colSpan={columns} className="py-6 text-center text-slate-400">
                    {disposables
                      ? "Add the plates, cups and cutlery you buy, then set how many an order uses below."
                      : vegetables
                        ? "Add the vegetables you buy (or use Quick add), record each purchase with Add stock, then use them in the recipes."
                        : "Add the ingredients you buy, then give each dish a recipe."}
                  </td>
                </tr>
              )}
              {list.length > 0 && shown.length === 0 && (
                <tr>
                  <td colSpan={columns} className="py-6 text-center text-slate-500">
                    No items match "{search.trim()}".
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </TableWrap>
      </Card>
    </div>
  );
}

function StockRow({
  item,
  canEdit,
  godown,
  columns,
  editing,
  open,
  onOpen,
  onEdit,
  onSave,
  saving,
  onDelete,
}: {
  item: StockItem;
  canEdit: boolean;
  /** The godown column is shown. */
  godown: boolean;
  columns: number;
  editing: boolean;
  open: "update" | "history" | "dishes" | "buy" | null;
  onOpen: (panel: "update" | "history" | "dishes" | "buy" | null) => void;
  onEdit: (on: boolean) => void;
  onSave: (input: StockItemInput) => void;
  saving: boolean;
  onDelete: () => void;
}) {
  const bought = inPurchaseUnits(item.onHand, item);
  return (
    <>
      <tr className="border-t border-slate-100" data-stock={item.name}>
        <td>
          <span className="font-medium text-slate-800">{item.name}</span> {item.low && <Badge tone="red">Low</Badge>}{" "}
          {!item.isActive && <Badge tone="gray">Not in use</Badge>}
          {(item.usedIn?.length ?? 0) > 0 && (
            <button
              type="button"
              className="mt-0.5 block text-xs text-slate-500 underline"
              onClick={() => onOpen(open === "dishes" ? null : "dishes")}
            >
              Used in {new Set(item.usedIn!.map((u) => u.foodItemId)).size} dish
              {new Set(item.usedIn!.map((u) => u.foodItemId)).size === 1 ? "" : "es"}
            </button>
          )}
        </td>
        <td className="text-right tabular-nums">
          {qty(item.onHand, item.unit)}
          {bought && <span className="block text-xs text-slate-400">{bought}</span>}
        </td>
        {godown && (
          <td className="text-right tabular-nums text-slate-600">
            {item.godownOnHand !== 0 ? qty(item.godownOnHand, item.unit) : "-"}
          </td>
        )}
        <td className="text-right tabular-nums text-slate-600">
          {item.reorderLevel ? qty(item.reorderLevel, item.unit) : "-"}
        </td>
        <td className="text-right tabular-nums">
          {rupees(item.avgCost * item.purchaseFactor)}
          <span className="text-xs text-slate-400">/{purchaseWord(item)}</span>
        </td>
        <td className="text-right tabular-nums">{rupees(item.value + item.godownValue)}</td>
        <td>
          <div className="flex flex-wrap justify-end gap-x-3 gap-y-1 text-xs font-medium">
            {canEdit && (
              <>
                {(item.category === "disposable" || item.category === "vegetable") && (
                  <button
                    type="button"
                    className="rounded-md px-2 py-1 text-sm font-medium transition-colors text-emerald-700 hover:bg-emerald-50"
                    onClick={() => onOpen("buy")}
                  >
                    Add stock
                  </button>
                )}
                <button
                  type="button"
                  className="rounded-md px-2 py-1 text-sm font-medium transition-colors text-orange-700 hover:bg-orange-50"
                  onClick={() => onOpen("update")}
                >
                  Update stock
                </button>
                <button
                  type="button"
                  className="rounded-md px-2 py-1 text-sm font-medium transition-colors text-slate-600 hover:bg-slate-100"
                  onClick={() => onEdit(!editing)}
                >
                  Edit
                </button>
                <button
                  type="button"
                  className="rounded-md px-2 py-1 text-sm font-medium transition-colors text-red-600 hover:bg-red-50"
                  onClick={onDelete}
                >
                  Delete
                </button>
              </>
            )}
            <button
              type="button"
              className="rounded-md px-2 py-1 text-sm font-medium transition-colors text-slate-600 hover:bg-slate-100"
              onClick={() => onOpen("history")}
            >
              History
            </button>
          </div>
        </td>
      </tr>
      {(editing || open) && (
        <tr>
          <td colSpan={columns} className="pb-3">
            {editing ? (
              <ItemForm
                initial={item}
                saving={saving}
                onSave={onSave}
                onCancel={() => onEdit(false)}
                showCategory
              />
            ) : open === "history" ? (
              <Ledger item={item} />
            ) : open === "dishes" ? (
              <DishesUsing item={item} />
            ) : open === "buy" ? (
              <BuyStockForm item={item} onDone={() => onOpen(null)} />
            ) : (
              open && <UpdateStockForm item={item} onDone={() => onOpen(null)} />
            )}
          </td>
        </tr>
      )}
    </>
  );
}
