import { useState } from "react";

import type { RecipeLine, RecipeModifierLine, RecipeRow, StockItem, StockUnit } from "../../../lib/types";
import { extractErrorMessage } from "../../../shared/api/client";
import { useMediaQuery } from "../../../shared/useMediaQuery";
import { Badge, Button, Card, ErrorText, Input, Select, TableWrap } from "../../../shared/ui/ui";
import { matchesSearch, rupees } from "../format";
import { QuantityField } from "./QuantityField";
import { useRecipes, useSaveRecipe, useSetDishCost, useStockItems } from "../queries";

/** A line being edited, with the unit its quantity is typed in (only while editing, never saved). */
type EditLine = RecipeLine & { entry?: StockUnit };
type EditExtra = RecipeModifierLine & { entry?: StockUnit };

/** What is saved: the lines without the editing-only unit. */
function plain<T extends { entry?: StockUnit }>(lines: T[]): Omit<T, "entry">[] {
  return lines.map(({ entry: _entry, ...rest }) => rest);
}

const NO_ROWS: RecipeRow[] = [];
const NO_ITEMS: StockItem[] = [];

function costTone(percent: number | null) {
  if (percent === null) return "text-slate-400";
  if (percent > 40) return "text-red-600";
  if (percent > 30) return "text-amber-700";
  return "text-green-700";
}

/** One line naming a dish's ingredients, or "No recipe". */
function recipeSummary(row: RecipeRow, names: Map<string, StockItem>) {
  if (!row.recipe) return "No recipe";
  return row.recipe.lines
    .map((l) => `${names.get(l.stockItemId)?.name ?? "?"} ${l.quantity}${names.get(l.stockItemId)?.unit ?? ""}`)
    .join(", ");
}

/**
 * Adds another dish's ingredients (times a number of portions) to the lines being edited. An ingredient both dishes use
 * is added up; one that is switched off in Inventory can't be picked in the editor, so it is left out and counted.
 */
function addDishLines(current: EditLine[], other: RecipeLine[], portions: number, activeIds: Set<string>) {
  const lines = current.map((l) => ({ ...l }));
  let added = 0;
  let skipped = 0;
  for (const o of other) {
    if (!activeIds.has(o.stockItemId)) {
      skipped++;
      continue;
    }
    const quantity = Math.round(o.quantity * portions * 1e6) / 1e6;
    const same = lines.find((l) => l.stockItemId === o.stockItemId);
    if (same) {
      same.quantity = Math.round((same.quantity + quantity) * 1e6) / 1e6;
      same.key = same.key || o.key;
    } else {
      lines.push({ stockItemId: o.stockItemId, quantity, key: o.key });
    }
    added++;
  }
  return { lines, added, skipped };
}

/**
 * A dish's cost can come from its recipe (worked out from the ingredients) or be typed by hand as the dish's own cost
 * per plate; the pick says which one counts when a dish has both. A dish with no recipe uses its own cost.
 */
function CostBox({ row }: { row: RecipeRow }) {
  const save = useSetDishCost();
  const [text, setText] = useState(row.manualCost === null ? "" : String(row.manualCost));
  const [mode, setMode] = useState<"recipe" | "manual">(row.costMode);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const trimmed = text.trim();
  const own = trimmed === "" ? null : Number(trimmed);
  const invalid = own !== null && (!Number.isFinite(own) || own < 0);
  const needsCost = mode === "manual" && own === null;
  // What would count if this were saved now.
  const usingOwn = own !== null && !invalid && (mode === "manual" || row.recipeCost === null);
  const shown = usingOwn ? own : row.recipeCost;
  const percent = shown !== null && row.price > 0 ? (shown / row.price) * 100 : null;
  const dirty = own !== row.manualCost || (own === null ? "recipe" : mode) !== row.costMode;

  return (
    <div className="flex flex-col gap-2 rounded-md border border-slate-200 bg-white p-3" data-testid="dish-cost">
      <p className="text-sm font-semibold text-slate-700">Cost of one {row.name}</p>
      <p className="text-xs text-slate-500">
        Recipe cost: {row.recipeCost === null ? "no recipe yet" : rupees(row.recipeCost)}, worked out from the
        ingredients at today's average stock cost. You can also type your own cost per plate, for a bought-in item or
        when you don't keep a recipe. With the recipe cost chosen, a dish that has no recipe uses its own cost.
      </p>
      <div className="flex flex-wrap items-end gap-3">
        <label className="text-xs font-medium text-slate-600">
          Own cost per plate (₹)
          <Input
            aria-label="Own cost per plate"
            className="mt-1 !w-36"
            type="number"
            min={0}
            step="0.01"
            inputMode="decimal"
            placeholder="Not set"
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              setSaved(false);
            }}
          />
        </label>
        <label className="text-xs font-medium text-slate-600">
          Use for food cost
          <Select
            aria-label="Which cost to use"
            className="mt-1 !w-44"
            value={mode}
            onChange={(e) => {
              setMode(e.target.value as "recipe" | "manual");
              setSaved(false);
            }}
          >
            <option value="recipe">Recipe cost</option>
            <option value="manual">My own cost</option>
          </Select>
        </label>
        <Button
          type="button"
          variant="secondary"
          loading={save.isPending}
          disabled={!dirty || invalid || needsCost}
          onClick={async () => {
            setError(null);
            try {
              await save.mutateAsync({ foodItemId: row.foodItemId, costPrice: own, costMode: own === null ? "recipe" : mode });
              setSaved(true);
            } catch (err) {
              setError(extractErrorMessage(err));
            }
          }}
        >
          Save cost
        </Button>
        {saved && !dirty && <span className="text-xs font-medium text-emerald-700">Saved</span>}
      </div>
      {invalid && <p className="text-xs text-red-600">Enter the cost as a number, zero or more.</p>}
      {needsCost && !invalid && <p className="text-xs text-amber-700">Type your own cost to use it, or choose the recipe cost.</p>}
      <p className="text-xs text-slate-600" data-testid="dish-cost-used">
        {shown === null
          ? "No cost yet: add a recipe below, or type your own cost, to see this dish's food cost."
          : `Cost counted: ${rupees(shown)} (${usingOwn ? "own cost" : "recipe"})${
              percent === null ? "" : ` · food cost ${percent.toFixed(1)}% of the ${rupees(row.price)} price`
            }`}
      </p>
      <ErrorText>{error}</ErrorText>
    </div>
  );
}

function RecipeEditor({
  row,
  items,
  others,
  onDone,
}: {
  row: RecipeRow;
  items: StockItem[];
  others: RecipeRow[];
  onDone: () => void;
}) {
  const save = useSaveRecipe();
  const [fromDish, setFromDish] = useState("");
  const [portions, setPortions] = useState("1");
  const [note, setNote] = useState<string | null>(null);
  const [lines, setLines] = useState<EditLine[]>(row.recipe?.lines ?? []);
  const [extras, setExtras] = useState<EditExtra[]>(row.recipe?.modifierLines ?? []);
  const [error, setError] = useState<string | null>(null);
  // The unit an ingredient is counted in (what the quantity is saved in); the quantity can be typed in another unit.
  const unitOf = (id: string) => items.find((i) => i._id === id)?.unit ?? "pcs";
  const options = row.modifierGroups.flatMap((g) => g.options.map((o) => ({ groupName: g.name, label: o.label })));
  const first = items[0]?._id ?? "";

  return (
    <div className="flex flex-col gap-3 rounded-md bg-slate-50 p-3">
      <CostBox row={row} />
      <p className="text-sm font-semibold text-slate-700">Ingredients for one {row.name}</p>
      {lines.map((line, i) => (
        <div key={i} className="flex flex-wrap items-center gap-2" data-testid="recipe-line">
          <Select
            aria-label="Ingredient"
            className="!w-48"
            value={line.stockItemId}
            onChange={(e) =>
              setLines((ls) => ls.map((l, j) => (j === i ? { ...l, stockItemId: e.target.value, entry: undefined } : l)))
            }
          >
            {items.map((item) => (
              <option key={item._id} value={item._id}>
                {item.name}
              </option>
            ))}
          </Select>
          <QuantityField
            key={`${i}-${line.stockItemId}`}
            label="Quantity"
            unit={unitOf(line.stockItemId)}
            value={line.quantity}
            entry={line.entry}
            onEntryChange={(entry) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, entry } : l)))}
            onChange={(quantity) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, quantity } : l)))}
          />
          <label
            className="flex items-center gap-1 text-xs text-slate-600"
            title="The dish is sold out when this runs out"
          >
            <input
              type="checkbox"
              checked={line.key}
              onChange={(e) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, key: e.target.checked } : l)))}
            />
            Key
          </label>
          <button
            type="button"
            className="text-xs text-red-600"
            onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))}
          >
            Remove
          </button>
        </div>
      ))}
      <div>
        <Button
          type="button"
          variant="secondary"
          disabled={!first}
          onClick={() => setLines((ls) => [...ls, { stockItemId: first, quantity: 0, key: false }])}
        >
          Add ingredient
        </Button>
      </div>

      {others.length > 0 && (
        <div className="flex flex-col gap-2 rounded-md border border-dashed border-slate-300 p-2">
          <p className="text-xs text-slate-500">
            Made from another dish? Add that dish's ingredients here, then change what is different. It is a copy: later
            changes to the other dish's recipe don't follow.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <Select
              aria-label="Add the ingredients of dish"
              className="!w-52"
              value={fromDish}
              onChange={(e) => {
                setFromDish(e.target.value);
                setNote(null);
              }}
            >
              <option value="">Choose a dish…</option>
              {others.map((o) => (
                <option key={o.foodItemId} value={o.foodItemId}>
                  {o.name}
                </option>
              ))}
            </Select>
            <label className="flex items-center gap-1 text-xs text-slate-600">
              Portions
              <Input
                aria-label="Portions of that dish"
                className="!w-20"
                type="number"
                min={0.1}
                step="any"
                value={portions}
                onChange={(e) => setPortions(e.target.value)}
              />
            </label>
            <Button
              type="button"
              variant="secondary"
              disabled={!fromDish || !(Number(portions) > 0)}
              onClick={() => {
                const dish = others.find((o) => o.foodItemId === fromDish);
                if (!dish?.recipe) return;
                const result = addDishLines(
                  lines,
                  dish.recipe.lines,
                  Number(portions),
                  new Set(items.map((i) => i._id))
                );
                setLines(result.lines);
                setNote(
                  `Added ${result.added} ingredient${result.added === 1 ? "" : "s"} from ${dish.name}` +
                    (result.skipped > 0 ? ` (${result.skipped} switched off in Inventory, left out)` : "") +
                    ". Check the quantities, then Save recipe."
                );
                setFromDish("");
              }}
            >
              Add its ingredients
            </Button>
          </div>
          {note && <p className="text-xs text-emerald-700">{note}</p>}
        </div>
      )}

      {options.length > 0 && (
        <>
          <p className="mt-2 text-sm font-semibold text-slate-700">Extra stock used by options</p>
          {extras.map((line, i) => (
            <div key={i} className="flex flex-wrap items-center gap-2">
              <Select
                aria-label="Option"
                className="!w-40"
                value={`${line.groupName}|${line.label}`}
                onChange={(e) => {
                  const [groupName, label] = e.target.value.split("|");
                  setExtras((xs) => xs.map((x, j) => (j === i ? { ...x, groupName, label } : x)));
                }}
              >
                {options.map((o) => (
                  <option key={`${o.groupName}|${o.label}`} value={`${o.groupName}|${o.label}`}>
                    {o.groupName}: {o.label}
                  </option>
                ))}
              </Select>
              <Select
                aria-label="Extra ingredient"
                className="!w-40"
                value={line.stockItemId}
                onChange={(e) =>
                  setExtras((xs) => xs.map((x, j) => (j === i ? { ...x, stockItemId: e.target.value, entry: undefined } : x)))
                }
              >
                {items.map((item) => (
                  <option key={item._id} value={item._id}>
                    {item.name}
                  </option>
                ))}
              </Select>
              <QuantityField
                key={`${i}-${line.stockItemId}`}
                label="Extra quantity"
                className="!w-24"
                unit={unitOf(line.stockItemId)}
                value={line.quantity}
                entry={line.entry}
                onEntryChange={(entry) => setExtras((xs) => xs.map((x, j) => (j === i ? { ...x, entry } : x)))}
                onChange={(quantity) => setExtras((xs) => xs.map((x, j) => (j === i ? { ...x, quantity } : x)))}
              />
              <button
                type="button"
                className="text-xs text-red-600"
                onClick={() => setExtras((xs) => xs.filter((_, j) => j !== i))}
              >
                Remove
              </button>
            </div>
          ))}
          <div>
            <Button
              type="button"
              variant="secondary"
              disabled={!first}
              onClick={() => setExtras((xs) => [...xs, { ...options[0], stockItemId: first, quantity: 0 }])}
            >
              Add option extra
            </Button>
          </div>
        </>
      )}

      <ErrorText>{error}</ErrorText>
      <div className="flex gap-2">
        <Button
          type="button"
          disabled={save.isPending}
          onClick={async () => {
            setError(null);
            try {
              await save.mutateAsync({
                foodItemId: row.foodItemId,
                lines: plain(lines),
                modifierLines: plain(extras),
              });
              onDone();
            } catch (err) {
              setError(extractErrorMessage(err));
            }
          }}
        >
          Save recipe
        </Button>
        <Button type="button" variant="secondary" onClick={onDone}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

export function RecipesTab({ canEdit, search = "" }: { canEdit: boolean; search?: string }) {
  const recipes = useRecipes();
  const everyItem = useStockItems().data ?? NO_ITEMS;
  const items = everyItem.filter((i) => i.isActive);
  const wide = useMediaQuery("(min-width: 768px)");
  const [editing, setEditing] = useState<string | null>(null);
  const [filter, setFilter] = useState<"all" | "missing" | "nocost">("all");
  // The search finds a dish by its name or by an ingredient of its recipe.
  const stockNames = new Map(everyItem.map((i) => [i._id, i.name]));
  const rows = (recipes.data ?? NO_ROWS)
    .filter((r) => filter === "all" || (filter === "missing" ? !r.recipe : r.costSource === null))
    .filter((r) =>
      matchesSearch(search, r.name, ...(r.recipe?.lines.map((l) => stockNames.get(l.stockItemId)) ?? []))
    );
  const missing = (recipes.data ?? NO_ROWS).filter((r) => !r.recipe).length;
  const noCost = (recipes.data ?? NO_ROWS).filter((r) => r.costSource === null).length;
  const withRecipe = (recipes.data ?? NO_ROWS).filter((r) => r.recipe && r.recipe.lines.length > 0);

  return (
    <Card>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-slate-600">
          Stock is used when a dish's KOT is sent. Dishes without a recipe don't touch stock. A dish's cost comes from its
          recipe or from its own cost per plate that you type; both can be kept.
        </p>
        <Select
          className="!w-56"
          aria-label="Show"
          value={filter}
          onChange={(e) => setFilter(e.target.value as "all" | "missing" | "nocost")}
        >
          <option value="all">All dishes</option>
          <option value="missing">Without a recipe ({missing})</option>
          <option value="nocost">Without any cost ({noCost})</option>
        </Select>
      </div>
      <ErrorText>{recipes.error ? extractErrorMessage(recipes.error) : null}</ErrorText>
      {wide ? (
        <TableWrap>
          <table className="w-full min-w-[46rem] text-sm">
            <thead>
              <tr>
                <th>Dish</th>
                <th>Recipe</th>
                <th className="text-right">Price</th>
                <th className="text-right">Recipe cost</th>
                <th className="text-right">Own cost</th>
                <th className="text-right">Food cost</th>
                <th className="pb-2" />
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <FoodRow
                  key={row.foodItemId}
                  row={row}
                  items={items}
                  withRecipe={withRecipe}
                  canEdit={canEdit}
                  editing={editing === row.foodItemId}
                  onEdit={(on) => setEditing(on ? row.foodItemId : null)}
                />
              ))}
              {rows.length === 0 && (
                <tr>
                  <td colSpan={7} className="py-6 text-center text-slate-500">
                    {search.trim() ? `No dishes match "${search.trim()}".` : "No dishes to show."}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </TableWrap>
      ) : (
        <ul className="flex flex-col gap-3">
          {rows.map((row) => (
            <FoodCard
              key={row.foodItemId}
              row={row}
              items={items}
              withRecipe={withRecipe}
              canEdit={canEdit}
              editing={editing === row.foodItemId}
              onEdit={(on) => setEditing(on ? row.foodItemId : null)}
            />
          ))}
          {rows.length === 0 && (
            <li className="py-6 text-center text-sm text-slate-500">
              {search.trim() ? `No dishes match "${search.trim()}".` : "No dishes to show."}
            </li>
          )}
        </ul>
      )}
    </Card>
  );
}

function FoodRow({
  row,
  items,
  withRecipe,
  canEdit,
  editing,
  onEdit,
}: {
  row: RecipeRow;
  items: StockItem[];
  withRecipe: RecipeRow[];
  canEdit: boolean;
  editing: boolean;
  onEdit: (on: boolean) => void;
}) {
  const names = new Map(items.map((i) => [i._id, i]));
  return (
    <>
      <tr className="border-t border-slate-100" data-recipe={row.name}>
        <td className="font-medium text-slate-800">
          {row.name} {row.soldOutByStock && <Badge tone="red">Sold out (stock)</Badge>}
        </td>
        <td className="text-xs text-slate-600">
          {recipeSummary(row, names)}
        </td>
        <td className="text-right tabular-nums">{rupees(row.price)}</td>
        <td className={`text-right tabular-nums ${row.costSource === "recipe" ? "font-semibold text-slate-900" : "text-slate-500"}`}>
          {row.recipeCost === null ? "-" : rupees(row.recipeCost)}
        </td>
        <td className={`text-right tabular-nums ${row.costSource === "manual" ? "font-semibold text-slate-900" : "text-slate-500"}`}>
          {row.manualCost === null ? "-" : rupees(row.manualCost)}
        </td>
        <td className={`py-2 text-right font-semibold tabular-nums ${costTone(row.costPercent)}`}>
          {row.costPercent === null ? "-" : `${row.costPercent.toFixed(1)}%`}
          {row.costSource && (
            <span className="block text-[11px] font-normal text-slate-400">
              {row.costSource === "manual" ? "own cost" : "recipe"}
            </span>
          )}
        </td>
        <td className="text-right">
          {canEdit && (
            <button
              type="button"
              className="text-xs font-medium text-orange-600 hover:underline"
              onClick={() => onEdit(!editing)}
            >
              {row.recipe ? "Edit recipe & cost" : "Add recipe or cost"}
            </button>
          )}
        </td>
      </tr>
      {editing && (
        <tr>
          <td colSpan={7} className="pb-3">
            {items.length === 0 ? (
              <p className="text-sm text-amber-700">Add stock items first.</p>
            ) : (
              <RecipeEditor
                row={row}
                items={items}
                others={withRecipe.filter((r) => r.foodItemId !== row.foodItemId)}
                onDone={() => onEdit(false)}
              />
            )}
          </td>
        </tr>
      )}
    </>
  );
}

/** A dish on a phone: its details as a card, with the recipe and cost editor opening under it. */
function FoodCard({
  row,
  items,
  withRecipe,
  canEdit,
  editing,
  onEdit,
}: {
  row: RecipeRow;
  items: StockItem[];
  withRecipe: RecipeRow[];
  canEdit: boolean;
  editing: boolean;
  onEdit: (on: boolean) => void;
}) {
  const names = new Map(items.map((i) => [i._id, i]));
  return (
    <li className="rounded-lg border border-slate-200 p-3" data-recipe={row.name}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium text-slate-800">{row.name}</span>
        {row.soldOutByStock && <Badge tone="red">Sold out (stock)</Badge>}
      </div>
      <p className="mt-1 text-xs text-slate-600">{recipeSummary(row, names)}</p>
      <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-sm">
        <dt className="text-slate-500">Price</dt>
        <dd className="text-right tabular-nums">{rupees(row.price)}</dd>
        <dt className="text-slate-500">Recipe cost</dt>
        <dd className={`text-right tabular-nums ${row.costSource === "recipe" ? "font-semibold text-slate-900" : "text-slate-500"}`}>
          {row.recipeCost === null ? "-" : rupees(row.recipeCost)}
        </dd>
        <dt className="text-slate-500">Own cost</dt>
        <dd className={`text-right tabular-nums ${row.costSource === "manual" ? "font-semibold text-slate-900" : "text-slate-500"}`}>
          {row.manualCost === null ? "-" : rupees(row.manualCost)}
        </dd>
        <dt className="text-slate-500">Food cost</dt>
        <dd className={`text-right font-semibold tabular-nums ${costTone(row.costPercent)}`}>
          {row.costPercent === null ? "-" : `${row.costPercent.toFixed(1)}%`}
          {row.costSource && (
            <span className="ml-1 text-[11px] font-normal text-slate-400">
              ({row.costSource === "manual" ? "own cost" : "recipe"})
            </span>
          )}
        </dd>
      </dl>
      {canEdit && (
        <div className="mt-2 border-t border-slate-100 pt-2">
          <button
            type="button"
            className="text-sm font-medium text-orange-600 hover:underline"
            onClick={() => onEdit(!editing)}
          >
            {row.recipe ? "Edit recipe & cost" : "Add recipe or cost"}
          </button>
        </div>
      )}
      {editing && (
        <div className="mt-2">
          {items.length === 0 ? (
            <p className="text-sm text-amber-700">Add stock items first.</p>
          ) : (
            <RecipeEditor
              row={row}
              items={items}
              others={withRecipe.filter((r) => r.foodItemId !== row.foodItemId)}
              onDone={() => onEdit(false)}
            />
          )}
        </div>
      )}
    </li>
  );
}
