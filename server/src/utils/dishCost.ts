/**
 * What one plate of a dish costs the restaurant. There are two ways to know it and a dish can have both:
 *  - the recipe cost: its ingredients at the stock items' current average cost (worked out, never typed);
 *  - the owner's own cost per plate (`FoodItem.costPrice`), typed by hand: for a bought-in item with no recipe, or
 *    when the recipe is not worth keeping up to date.
 * `costMode` says which one counts when both exist. Left unset (or `recipe`) the recipe counts and the own cost is
 * the fallback for a dish with no recipe; `manual` makes the own cost count even if there is a recipe.
 */
export type CostMode = "recipe" | "manual";
export type CostSource = "recipe" | "manual";

export interface DishCostInput {
  mode?: CostMode | null;
  /** The owner's own cost per plate; null or undefined = not set (0 is a real cost). */
  manual?: number | null;
  /** The cost worked out from the recipe; null when the dish has no recipe. */
  recipe: number | null;
}

export function hasManualCost(manual: number | null | undefined): manual is number {
  return typeof manual === "number" && Number.isFinite(manual) && manual >= 0;
}

/** The cost to use and where it came from, or null when the dish has neither. */
export function chooseDishCost(input: DishCostInput): { cost: number; source: CostSource } | null {
  const manual = hasManualCost(input.manual) ? input.manual : null;
  if (input.mode === "manual" && manual !== null) return { cost: manual, source: "manual" };
  if (input.recipe !== null) return { cost: input.recipe, source: "recipe" };
  if (manual !== null) return { cost: manual, source: "manual" };
  return null;
}
