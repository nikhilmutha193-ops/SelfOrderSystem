import type { KotQueueGroup, OrderItem, OrderPriority } from "../../lib/types";
import { api } from "../../shared/api/client";

export interface KotPrintResult {
  round: number | null;
  tokenNumber?: number;
  items: OrderItem[];
  message?: string;
  /** Dishes with no station that made no KOT and were marked served (plates). */
  servedDirect?: number;
}

export const kitchenApi = {
  queue: (tableId?: string, stationId?: string) =>
    api.get<KotQueueGroup[]>("/orders/kot/queue", { params: { tableId, stationId } }).then((res) => res.data),
  // With an item the reprint is that one dish on its own ticket (same token); left out, the whole round.
  reprintKot: (orderId: string, round: number, itemId?: string) =>
    api.post<{ queued: number }>(`/orders/${orderId}/kot/${round}/reprint`, { itemId }).then((res) => res.data),
  printKot: (orderId: string) => api.post<KotPrintResult>(`/orders/${orderId}/kot/print`).then((res) => res.data),
  kotPdf: (orderId: string, round: number, itemId?: string) =>
    api
      .get<Blob>(`/orders/${orderId}/kot/${round}/pdf`, { params: { itemId }, responseType: "blob" })
      .then((res) => res.data),
  // `quantity` moves only that many plates of a line on (the rest stay where they are); left out, the whole line.
  startPreparing: (itemId: string, quantity?: number) =>
    api.patch<OrderItem>(`/orders/items/${itemId}/preparing`, { quantity }).then((res) => res.data),
  markReady: (itemId: string, quantity?: number) =>
    api.patch<OrderItem>(`/orders/items/${itemId}/ready`, { quantity }).then((res) => res.data),
  serve: (itemId: string, quantity?: number) =>
    api.patch<OrderItem>(`/orders/items/${itemId}/serve`, { quantity }).then((res) => res.data),
  // With a token the priority is for that ticket only (null: the ticket of dishes not sent yet).
  setPriority: (orderId: string, priority: OrderPriority, token?: number | null) =>
    api.patch<{ priority: OrderPriority }>(`/orders/${orderId}/priority`, { priority, token }).then((res) => res.data),
};

export async function openPdfInTab(tab: Window | null, loadPdf: () => Promise<Blob>): Promise<void> {
  try {
    const blob = await loadPdf();
    if (tab) tab.location.href = URL.createObjectURL(blob);
  } catch (err) {
    tab?.close();
    throw err;
  }
}
