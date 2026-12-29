import { useEffect, useState } from "react";

import type { MenuCategory } from "../lib/types";
import { api } from "../shared/api/client";
import { Switch } from "../shared/ui/ui";

const NO_IDS: string[] = [];

/**
 * Settings → Kitchen tickets: categories whose dishes each print on a KOT ticket of their own (with the round's token),
 * whatever the category split says. A category merged onto a shared ticket can't be chosen here.
 */
export function KotDishTickets({
  categoryIds = NO_IDS,
  perPlate,
  merged = NO_IDS,
  onChange,
}: {
  categoryIds?: string[];
  perPlate: boolean;
  /** Categories in a "Merge categories on one ticket" group (only while the split is on). */
  merged?: string[];
  onChange: (next: { dishTicketCategoryIds: string[]; dishTicketPerPlate: boolean }) => void;
}) {
  const [categories, setCategories] = useState<{ _id: string; name: string }[]>([]);

  useEffect(() => {
    let cancelled = false;
    api
      .get<MenuCategory[]>("/menu")
      .then((res) => {
        if (!cancelled) setCategories(res.data.map((c) => ({ _id: c._id, name: c.name })));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const mergedSet = new Set(merged);
  const toggle = (id: string) =>
    onChange({
      dishTicketCategoryIds: categoryIds.includes(id) ? categoryIds.filter((c) => c !== id) : [...categoryIds, id],
      dishTicketPerPlate: perPlate,
    });

  return (
    <div className="mt-4 rounded-lg border border-slate-200 p-3" data-testid="kot-dish-tickets">
      <p className="text-sm font-medium text-slate-900">One ticket for each dish</p>
      <p className="mt-0.5 text-xs text-slate-500">
        Dishes of the categories ticked here each print on a KOT of their own, with the same token as the rest of the
        order, for example drinks for the bar or desserts. The ticket says "Ticket 2 of 3". Other dishes print as above.
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        {categories.map((category) => {
          const on = categoryIds.includes(category._id);
          const blocked = !on && mergedSet.has(category._id);
          return (
            <label
              key={category._id}
              title={blocked ? "This category is merged onto a shared ticket above" : undefined}
              className={`inline-flex min-h-9 cursor-pointer items-center gap-2 rounded-lg border px-3 text-sm ${
                on ? "border-orange-400 bg-orange-50 text-orange-800" : "border-slate-300 bg-white text-slate-700"
              } ${blocked ? "cursor-not-allowed opacity-40" : ""}`}
            >
              <input type="checkbox" checked={on} disabled={blocked} onChange={() => toggle(category._id)} />
              {category.name}
              {blocked && <span className="text-xs">(merged)</span>}
            </label>
          );
        })}
        {categories.length === 0 && <span className="text-sm text-slate-500">No categories on the menu yet.</span>}
      </div>
      {categoryIds.length > 0 && (
        <div className="mt-3 rounded-lg bg-slate-50 px-3 py-2.5">
          <Switch
            id="kot-dish-per-plate"
            checked={perPlate}
            onChange={(v) => onChange({ dishTicketCategoryIds: categoryIds, dishTicketPerPlate: v })}
            label="One ticket for each plate"
            description={perPlate ? "2 × Coffee prints two tickets of 1 × Coffee." : "2 × Coffee prints one ticket saying 2 x Coffee."}
          />
        </div>
      )}
    </div>
  );
}
