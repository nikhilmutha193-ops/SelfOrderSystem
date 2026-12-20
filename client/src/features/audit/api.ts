import { api } from "../../shared/api/client";

export type DayStatus = "saved" | "changed" | "missing" | "not-saved";

export interface AuditEntry {
  _id: string;
  actorName: string;
  action: string;
  summary: string;
  createdAt: string;
  /** The business date the entry belongs to (a business day can end after midnight). */
  date: string;
}

export interface AuditDay {
  date: string;
  /** Every entry of the day, whatever the filters. */
  count: number;
  /** Against the day's backup file: up to date, entries added since, entries missing here, or never saved. */
  status: DayStatus;
  saved: { entries: number; sizeBytes: number; savedAt: string; trigger: "manual" | "scheduled" } | null;
}

export interface AuditList {
  from: string;
  to: string;
  /** The newest `limit` entries that match the filters. */
  entries: AuditEntry[];
  /** How many entries match the filters in all. */
  total: number;
  days: AuditDay[];
  actors: string[];
  actions: string[];
  storage: { available: boolean };
}

export interface AuditQuery {
  from?: string;
  to?: string;
  actor?: string;
  action?: string;
  limit?: number;
}

export interface BackUpResult {
  days: { date: string; status: "saved" | "empty" | "kept"; entries: number }[];
  saved: number;
  kept: number;
}

export interface RestoreResult {
  added: number;
  alreadyThere: number;
  skipped: number;
}

export const auditApi = {
  list: (query: AuditQuery) => api.get<AuditList>("/audit", { params: query }).then((res) => res.data),
  backUp: (from: string, to: string) => api.post<BackUpResult>("/audit/backup", { from, to }).then((res) => res.data),
  restoreFile: (file: unknown) => api.post<RestoreResult>("/audit/restore", file).then((res) => res.data),
  restoreDay: (date: string) => api.post<RestoreResult>(`/audit/days/${date}/restore`).then((res) => res.data),
  /** A day as a file: built from the database now, or the saved copy. */
  dayFile: (date: string, saved: boolean) =>
    api
      .get<Blob>(`/audit/days/${date}/download`, { params: saved ? { saved: 1 } : undefined, responseType: "blob" })
      .then((res) => res.data),
};
