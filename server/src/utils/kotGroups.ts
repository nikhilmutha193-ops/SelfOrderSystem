/** Categories printed together on one KOT ticket. Every other category gets a ticket of its own. */
export interface KotCategoryGroup {
  categoryIds: { toString(): string }[];
}

interface CategorisedItem {
  categoryId?: { toString(): string } | null;
  categoryName?: string | null;
}

/**
 * The ticket an item belongs to when the KOT is split by category: the group its category was merged into, else
 * its own category. Items without a category share one "Other" ticket.
 */
export function kotTicketKey(item: CategorisedItem, groups: KotCategoryGroup[] | undefined): string {
  const id = item.categoryId?.toString();
  if (id) {
    const index = (groups ?? []).findIndex((g) => g.categoryIds.some((c) => c.toString() === id));
    if (index >= 0) return `group:${index}`;
    return `category:${id}`;
  }
  return `name:${item.categoryName ?? ""}`;
}

/** What the ticket is headed with: its categories' names, joined when several were merged. */
export function kotTicketLabel(items: CategorisedItem[]): string {
  const names: string[] = [];
  for (const item of items) {
    const name = item.categoryName || "Other";
    if (!names.includes(name)) names.push(name);
  }
  return names.join(" + ");
}

/** How a round's dishes are cut into tickets (Settings → Kitchen tickets). */
export interface KotTicketRules {
  splitByCategory?: boolean;
  categoryGroups?: KotCategoryGroup[];
  /** Categories whose dishes each print on a ticket of their own, whatever the split says. */
  dishTicketCategoryIds?: { toString(): string }[];
  /** With those: one ticket for each plate instead of one for each dish line. */
  dishTicketPerPlate?: boolean;
}

export interface KotSection<T> {
  /** The category (or merged categories) the ticket is headed with, when tickets are split by category. */
  label?: string;
  items: T[];
  /** A dish on a ticket of its own. */
  own: boolean;
}

type TicketItem = CategorisedItem & { quantity: number; total?: number; freeQty?: number };

/** A plate of a line as a line of its own (quantity 1), keeping the line's other details. */
function plateOf<T extends TicketItem>(item: T, index: number): T {
  const plain = (typeof (item as { toObject?: () => T }).toObject === "function"
    ? (item as unknown as { toObject: () => T }).toObject()
    : { ...item }) as T;
  const free = item.freeQty ?? 0;
  return {
    ...plain,
    quantity: 1,
    freeQty: index < free ? 1 : 0,
    total: item.total !== undefined && item.quantity > 0 ? Math.round((item.total / item.quantity) * 100) / 100 : item.total,
  };
}

/**
 * Cuts the dishes of one KOT round (for one station) into tickets: dishes of a "one ticket for each dish" category each
 * get their own (or one per plate), the rest follow the category split and the merged categories, or share one ticket.
 * Tickets come in the order their first dish was added.
 */
export function splitKotTickets<T extends TicketItem>(items: T[], rules: KotTicketRules | null | undefined): KotSection<T>[] {
  const own = new Set((rules?.dishTicketCategoryIds ?? []).map((id) => id.toString()));
  const byCategory = !!rules?.splitByCategory;
  const sections: KotSection<T>[] = [];
  const shared = new Map<string, KotSection<T>>();
  for (const item of items) {
    const id = item.categoryId?.toString();
    if (id && own.has(id)) {
      const plates = rules?.dishTicketPerPlate ? Math.max(1, item.quantity) : 1;
      for (let i = 0; i < plates; i++) {
        const line = rules?.dishTicketPerPlate ? plateOf(item, i) : item;
        sections.push({ label: byCategory ? kotTicketLabel([item]) : undefined, items: [line], own: true });
      }
      continue;
    }
    const key = byCategory ? kotTicketKey(item, rules?.categoryGroups) : "all";
    let section = shared.get(key);
    if (!section) {
      section = { items: [], own: false };
      shared.set(key, section);
      sections.push(section);
    }
    section.items.push(item);
  }
  for (const section of sections) {
    if (!section.own && byCategory) section.label = kotTicketLabel(section.items);
  }
  return sections;
}
