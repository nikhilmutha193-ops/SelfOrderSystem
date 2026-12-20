import type { DayCloseRecord, DayReport, Shift } from "../../lib/types";
import { api } from "../../shared/api/client";

export interface ShiftRange {
  from?: string;
  to?: string;
  limit?: number;
}

export interface CashHistoryRange {
  from?: string;
  to?: string;
  type?: "in" | "out";
  person?: string;
  limit?: number;
}

/** One cash in / out entry from any shift. */
export interface CashHistoryEntry {
  shiftId: string;
  shiftOpenedAt: string;
  type: "in" | "out";
  amount: number;
  reason: string;
  /** Who made the entry; empty for entries saved before names were kept. */
  byName: string;
  at: string;
}

export interface CashHistory {
  movements: CashHistoryEntry[];
  /** Over everything that matches the filter, not just the rows returned. */
  totals: { cashIn: number; cashOut: number; net: number; inCount: number; outCount: number };
  /** Everyone who made an entry in the period, for the person pick. */
  people: string[];
}

export const shiftsApi = {
  current: () => api.get<{ shift: Shift | null }>("/shifts/current").then((res) => res.data.shift),
  /** The admin history: newest first, optionally between two business dates (YYYY-MM-DD). */
  history: (range: ShiftRange = {}) =>
    api.get<Shift[]>("/shifts", { params: { limit: 100, ...range } }).then((res) => res.data),
  /** Every cash in / out entry across shifts, newest first, with totals. */
  cashHistory: (range: CashHistoryRange = {}) =>
    api.get<CashHistory>("/shifts/cash-movements", { params: range }).then((res) => res.data),
  /** The cashier's view: the shifts of today's business day only. */
  today: () => api.get<Shift[]>("/shifts", { params: { scope: "day" } }).then((res) => res.data),
  open: (openingFloat: number) => api.post<Shift>("/shifts/open", { openingFloat }).then((res) => res.data),
  cash: (input: { type: "in" | "out"; amount: number; reason: string }) =>
    api.post<Shift>("/shifts/current/cash", input).then((res) => res.data),
  close: (input: { countedCash: number; note?: string }) =>
    api.post<Shift>("/shifts/current/close", input).then((res) => res.data),
  dayPreview: (date?: string) =>
    api
      .get<DayReport>("/day-close/preview", {
        params: date ? { date } : undefined,
      })
      .then((res) => res.data),
  closeDay: (input: { date?: string; carryForward?: boolean }) =>
    api.post<DayReport>("/day-close", input).then((res) => res.data),
  dayHistory: () => api.get<DayCloseRecord[]>("/day-close").then((res) => res.data),
};
