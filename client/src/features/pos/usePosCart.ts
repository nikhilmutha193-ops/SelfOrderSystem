import { useState } from "react";

import { newId } from "../../lib/id";
import type { PosMenu, PosMenuItem, SelectedModifier, ServeWhen } from "../../lib/types";
import { usePrintKot } from "../kitchen/queries";
import { ordersApi } from "../orders/api";
import { confirmDialog } from "../../shared/ui/confirm";
import { askGuestDetails } from "../../shared/ui/GuestDetailsHost";
import { useAddOrderItems, useGenerateBill, useOrder, useReopenBill } from "../orders/queries";
import { toOrderLines, type CreatePosOrderInput, type DraftLine } from "./api";
import { useCreatePosOrder } from "./queries";

export type NewOrderTarget = Omit<CreatePosOrderInput, "items" | "sendToKitchen">;

export interface SaveResult {
  id: string | null;
  kot: { round: number; tokenNumber?: number } | null;
  /** Dishes with no station: no KOT was made, they were marked served as the order was sent (plates). */
  servedDirect?: number;
  /** The invoice of a bill that was reopened to take more dishes, made again (same number) once they were sent. */
  invoice?: { number?: string; total: number };
}

const sameModifiers = (a: SelectedModifier[], b: SelectedModifier[]) =>
  a.length === b.length && a.every((m, i) => m.groupName === b[i].groupName && m.label === b[i].label);

/**
 * Ranks a dish against the typed term so the best match lands first - what Enter adds and what
 * appears at the top of the grid while searching. Exact short code beats a short code prefix
 * (both are a deliberate fast-add shortcut) beats the dish name starting with the term beats the
 * term just appearing somewhere in the name or code. 0 means no match at all.
 */
function matchScore(item: PosMenuItem, code: string, lower: string): number {
  const shortCode = item.shortCode?.toUpperCase() ?? "";
  const name = item.name.toLowerCase();
  if (shortCode === code) return 5;
  if (shortCode.startsWith(code)) return 4;
  if (name.startsWith(lower)) return 3;
  if (name.includes(lower)) return 2;
  if (shortCode.includes(code)) return 1;
  return 0;
}

export interface PriceTarget {
  orderType: "dine-in" | "takeaway";
  areaId?: string | null;
}

export function priceFor(item: PosMenuItem, target: PriceTarget): number {
  const prices = item.prices;
  if (!prices) return item.price;
  if (target.orderType === "takeaway" && prices.takeaway != null) return prices.takeaway;
  if (target.orderType === "dine-in" && target.areaId && prices.areas[target.areaId] != null) {
    return prices.areas[target.areaId];
  }
  return item.price;
}

export function pricedMenu(menu: PosMenu, target: PriceTarget): PosMenu {
  return {
    ...menu,
    items: menu.items.map((item) => ({
      ...item,
      price: priceFor(item, target),
    })),
  };
}

export function filterMenu(menu: PosMenu, search: string, category: string): PosMenuItem[] {
  const term = search.trim();
  if (term) {
    const code = term.toUpperCase();
    const lower = term.toLowerCase();
    return menu.items
      .map((item) => ({ item, score: matchScore(item, code, lower) }))
      .filter((ranked) => ranked.score > 0)
      .sort((a, b) => b.score - a.score || a.item.name.localeCompare(b.item.name))
      .map((ranked) => ranked.item);
  }
  return category === "all" ? menu.items : menu.items.filter((i) => i.categoryId === category);
}

export function hasOptions(item: PosMenuItem) {
  // A dish whose category asks "before or after the meal" opens its dialog too, so staff are asked.
  return item.modifierGroups.some((g) => g.options.length > 0) || !!item.askServeTiming;
}

export function usePosCart() {
  const [orderId, setOrderId] = useState<string | null>(null);
  const [draft, setDraft] = useState<DraftLine[]>([]);
  const detail = useOrder(orderId ?? undefined, 10000).data ?? null;
  const activeDetail = detail && detail.order._id === orderId ? detail : null;

  const createOrder = useCreatePosOrder();
  const addItems = useAddOrderItems();
  const reopenBill = useReopenBill();
  const printKot = usePrintKot();
  const generateBill = useGenerateBill();

  function open(id: string | null) {
    setOrderId(id);
    setDraft([]);
  }

  function addLine(
    item: PosMenuItem,
    quantity: number,
    modifiers: SelectedModifier[] = [],
    note = "",
    isJain = false,
    isPacked = false,
    serveWhen: ServeWhen | null = null
  ) {
    setDraft((lines) => {
      const same = lines.find(
        (l) =>
          l.item._id === item._id &&
          l.note === note &&
          !!l.isJain === isJain &&
          !!l.isPacked === isPacked &&
          (l.serveWhen ?? null) === serveWhen &&
          sameModifiers(l.modifiers, modifiers)
      );
      if (same) return lines.map((l) => (l === same ? { ...l, quantity: l.quantity + quantity } : l));
      return [...lines, { key: newId(), item, quantity, modifiers, note, isJain, isPacked, serveWhen }];
    });
  }

  function changeQuantity(key: string, delta: number) {
    setDraft((lines) =>
      lines.flatMap((l) => {
        if (l.key !== key) return [l];
        const quantity = l.quantity + delta;
        if (quantity <= 0) return [];
        // Free plates never outnumber the plates on the line.
        return [{ ...l, quantity, freeQty: l.freeQty ? Math.min(l.freeQty, quantity) : l.freeQty }];
      })
    );
  }

  /** Replaces what was chosen for a draft line (quantity, options, Jain, spice and comment, pack). */
  function updateLine(
    key: string,
    quantity: number,
    modifiers: SelectedModifier[],
    note: string,
    isJain = false,
    isPacked = false,
    serveWhen: ServeWhen | null = null
  ) {
    setDraft((lines) =>
      lines.map((l) =>
        l.key === key
          ? {
              ...l,
              quantity,
              freeQty: l.freeQty ? Math.min(l.freeQty, quantity) : l.freeQty,
              modifiers,
              note,
              isJain,
              isPacked,
              serveWhen,
            }
          : l
      )
    );
  }

  /**
   * Staff can give plates of a new dish on the house (a reason is asked for the first one), within the limits of
   * Settings > Billing. The line keeps its quantity; only the plates that are not free are charged.
   */
  function addFree(
    key: string,
    reason = "",
    // The limits (Settings > Billing) and the free plates the saved order already has, so the cart stays within them.
    rules: { limits: { perItem: number; perOrder: number }; savedByDish: Record<string, number> } = {
      limits: { perItem: 1, perOrder: 0 },
      savedByDish: {},
    }
  ) {
    setDraft((lines) => {
      const line = lines.find((l) => l.key === key);
      if (!line || (line.freeQty ?? 0) >= line.quantity) return lines;
      const text = reason.trim() || line.complimentaryReason || "";
      if (text.length < 3) return lines;
      const dishFree =
        lines.filter((l) => l.item._id === line.item._id).reduce((n, l) => n + (l.freeQty ?? 0), 0) +
        (rules.savedByDish[line.item._id] ?? 0);
      const allFree =
        lines.reduce((n, l) => n + (l.freeQty ?? 0), 0) + Object.values(rules.savedByDish).reduce((n, v) => n + v, 0);
      if (dishFree + 1 > rules.limits.perItem) return lines;
      if (rules.limits.perOrder > 0 && allFree + 1 > rules.limits.perOrder) return lines;
      return lines.map((l) => (l === line ? { ...l, freeQty: (l.freeQty ?? 0) + 1, complimentaryReason: text } : l));
    });
  }

  /** Takes one free plate back (the plate is charged again). */
  function removeFree(key: string) {
    setDraft((lines) =>
      lines.map((l) => {
        if (l.key !== key || !l.freeQty) return l;
        const freeQty = l.freeQty - 1;
        return { ...l, freeQty, complimentaryReason: freeQty > 0 ? l.complimentaryReason : undefined };
      })
    );
  }

  function removeLine(key: string) {
    setDraft((lines) => lines.filter((l) => l.key !== key));
  }

  async function save(send: boolean, target: NewOrderTarget): Promise<SaveResult> {
    let id = orderId;
    let kot: SaveResult["kot"] = null;
    let servedDirect = 0;
    // Set when the bill had to be reopened for these dishes: it is made again after the kitchen has them.
    let reopened = false;
    if (draft.length > 0) {
      const items = toOrderLines(draft);
      if (!id) {
        // A new order for a table asks for the details the admin turned on (Tables page: name, members, phone, date of
        // birth); staff can skip it (the order is then just "Guest"). What the screen already has is not asked again.
        if (target.tableId && !target.customerName?.trim()) {
          const details = await askGuestDetails({
            known: { members: target.members !== undefined, phone: !!target.customerPhone },
          });
          target = { ...target, ...details };
        }
        const created = await createOrder.mutateAsync({
          ...target,
          sendToKitchen: send,
          items,
        });
        setOrderId(created.order._id);
        setDraft([]);
        return { id: created.order._id, kot: created.kot, servedDirect: created.servedDirect ?? 0 };
      }
      // The invoice of this order was already made (for example printed before the guests paid): more dishes need the
      // bill reopened first. It keeps its invoice number, and is made again when billed.
      if (activeDetail?.order.status === "billed") {
        const ok = await confirmDialog({
          title: "The invoice is already made",
          message: `Adding dishes reopens invoice ${activeDetail.order.invoiceNumber ?? ""}. It keeps its number and is updated with the new dishes once the kitchen has them.`,
          confirmLabel: "Reopen and add dishes",
          cancelLabel: "Keep as it is",
          tone: "primary",
        });
        if (!ok) throw new Error("The dishes were not added: the invoice was left as it is.");
        await reopenBill.mutateAsync({ orderId: id, reason: "More dishes added at the counter" });
        reopened = true;
      }
      await addItems.mutateAsync({ orderId: id, items });
      setDraft([]);
    }
    const unsent =
      draft.length > 0 || (activeDetail?.items ?? []).some((i) => i.kotRound == null && i.status === "pending");
    if (send && id && unsent) {
      const result = await printKot.mutateAsync(id);
      if (result.round) kot = { round: result.round, tokenNumber: result.tokenNumber };
      servedDirect = result.servedDirect ?? 0;
    }
    // The invoice is made again at once (same number, new total), so Settle and Print invoice use the new amount.
    let invoice: SaveResult["invoice"];
    if (reopened && send && id) {
      try {
        const billed = await generateBill.mutateAsync({ orderId: id });
        if (billed.bill) invoice = { number: billed.invoiceNumber, total: billed.bill.grandTotal };
      } catch {
        // Still reopened: the cashier can press Bill, which says what is in the way.
      }
    }
    return { id, kot, servedDirect, ...(invoice && { invoice }) };
  }

  async function bill(id: string): Promise<boolean> {
    const current = await ordersApi.get(id);
    if (current.order.status !== "open") return false;
    await generateBill.mutateAsync({ orderId: id });
    return true;
  }

  return {
    orderId,
    draft,
    detail: activeDetail,
    open,
    addLine,
    changeQuantity,
    updateLine,
    addFree,
    removeFree,
    removeLine,
    save,
    bill,
  };
}
