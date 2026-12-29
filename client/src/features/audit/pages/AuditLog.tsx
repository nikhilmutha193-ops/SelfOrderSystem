import { ChevronDown, ChevronRight, DatabaseBackup, Download, RotateCcw, Upload } from "lucide-react";
import { useMemo, useRef, useState } from "react";

import { useCanEdit } from "../../../lib/adminAuth";
import { formatIstTime } from "../../../lib/istDate";
import { extractErrorMessage } from "../../../shared/api/client";
import { DATE_TIME, sheet } from "../../../shared/export/excel";
import { confirmDialog } from "../../../shared/ui/confirm";
import { ExcelButton } from "../../../shared/ui/ExcelButton";
import { usePageTour, type TourStep } from "../../../shared/ui/PageTour";
import { Alert, Badge, Button, Card, EmptyState, Input, PageHeader, Select, Skeleton } from "../../../shared/ui/ui";
import { formatDay, periodPresets } from "../../analytics/period";
import { auditApi, type AuditDay, type AuditEntry, type DayStatus } from "../api";
import { useAudit, useBackUpDays, useRestoreDay, useRestoreFile } from "../queries";

const NO_ENTRIES: AuditEntry[] = [];
const NO_DAYS: AuditDay[] = [];
const NO_NAMES: string[] = [];
const QUICK = ["Today", "Yesterday", "Last 7 days", "Last 30 days", "This month", "Last month"];
const PAGE = 200;
const MAX_FILE_BYTES = 20 * 1024 * 1024;

const ACTION_TONE: Record<string, "gray" | "amber" | "red" | "green"> = {
  "order.pay": "green",
  "order.cancel": "red",
  "order.clear": "red",
  "orderItem.cancel": "amber",
  "data.reset": "red",
  "auth.otp.login": "green",
  "auth.otp.twostep": "green",
  "auth.otp.issue": "amber",
  "auth.otp.enable": "amber",
  "auth.otp.disable": "amber",
  "auth.otp.revoke": "amber",
  "auth.otp.failed": "red",
  "auth.otp.masterkey": "red",
  "auth.otp.masterkey.make": "amber",
  "auth.otp.masterkey.setting": "amber",
  "auth.otp.masterkey.remove": "amber",
};

const STATUS: Record<DayStatus, { tone: "green" | "amber" | "red" | "gray"; label: string }> = {
  saved: { tone: "green", label: "Backed up" },
  changed: { tone: "amber", label: "Changed since backup" },
  missing: { tone: "red", label: "Entries missing here" },
  "not-saved": { tone: "gray", label: "Not backed up" },
};

function saveBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

function entrySheet(rows: AuditEntry[]) {
  return sheet<AuditEntry>({
    name: "Audit log",
    columns: [
      { header: "Business date", value: (e) => e.date, width: 14 },
      { header: "Date and time", value: (e) => new Date(e.createdAt), format: DATE_TIME, width: 18 },
      { header: "Who", value: (e) => e.actorName, width: 16 },
      { header: "Action", value: (e) => e.action, width: 18 },
      { header: "Details", value: (e) => e.summary, width: 70 },
    ],
    rows,
  });
}

function formatSavedAt(iso: string) {
  return new Date(iso).toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  });
}

function EntryRows({ entries }: { entries: AuditEntry[] }) {
  return (
    <>
      {/* Phones: one card per entry. From md: a table. */}
      <ul className="flex flex-col gap-2 md:hidden" role="list">
        {entries.map((e) => (
          <li key={e._id} className="rounded-lg border border-slate-200 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Badge tone={ACTION_TONE[e.action] || "gray"}>{e.action}</Badge>
              <span className="text-xs text-slate-500">
                {formatIstTime(e.createdAt)} · {e.actorName}
              </span>
            </div>
            <p className="mt-1.5 break-words text-sm text-slate-800">{e.summary}</p>
          </li>
        ))}
      </ul>
      <div className="hidden md:block">
        <table className="w-full min-w-[36rem] text-sm">
          <thead>
            <tr className="text-left text-xs text-slate-500">
              <th className="w-24 py-1.5">Time</th>
              <th className="w-36">Who</th>
              <th className="w-44">Action</th>
              <th>Details</th>
            </tr>
          </thead>
          <tbody>
            {entries.map((e) => (
              <tr key={e._id} className="border-t border-slate-100 align-top">
                <td className="whitespace-nowrap py-1.5 text-slate-500">{formatIstTime(e.createdAt)}</td>
                <td className="font-medium text-slate-700">{e.actorName}</td>
                <td>
                  <Badge tone={ACTION_TONE[e.action] || "gray"}>{e.action}</Badge>
                </td>
                <td className="break-words text-slate-700">{e.summary}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

/**
 * Admin → Audit Log: sensitive staff actions, browsed one business day at a time. Entries are never deleted. Every
 * finished day is also saved to its own backup file (separate from Backup & Restore), by itself once a day, and a day can
 * be saved, downloaded or restored by hand here.
 */
export default function AuditLog() {
  const canEdit = useCanEdit("audit");
  const presets = useMemo(() => periodPresets().filter((p) => QUICK.includes(p.label)), []);
  const [period, setPeriod] = useState(() => {
    const week = periodPresets().find((p) => p.label === "Last 7 days")!;
    return { from: week.from, to: week.to };
  });
  const [actor, setActor] = useState("");
  const [action, setAction] = useState("");
  const [limit, setLimit] = useState(PAGE);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [message, setMessage] = useState<{ tone: "success" | "error" | "info"; text: string } | null>(null);
  const [busyDay, setBusyDay] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const query = useMemo(
    () => ({ from: period.from, to: period.to, ...(actor && { actor }), ...(action && { action }), limit }),
    [period, actor, action, limit]
  );
  const audit = useAudit(query);
  const backUp = useBackUpDays();
  const restoreFile = useRestoreFile();
  const restoreDay = useRestoreDay();

  const data = audit.data;
  const entries = data?.entries ?? NO_ENTRIES;
  const days = data?.days ?? NO_DAYS;
  const actors = data?.actors ?? NO_NAMES;
  const actions = data?.actions ?? NO_NAMES;
  const storage = data?.storage.available ?? true;
  const needsBackup = days.filter((d) => d.status !== "saved").length;
  const filtered = !!(actor || action);

  const byDay = useMemo(() => {
    const map = new Map<string, AuditEntry[]>();
    for (const e of entries) map.set(e.date, [...(map.get(e.date) ?? []), e]);
    return map;
  }, [entries]);

  const tourSteps: TourStep[] = useMemo(
    () => [
      {
        target: "audit-log",
        title: "Sensitive staff actions, day by day",
        description:
          "Payments, cancellations and bulk clears for each business day, with who did it and when. Entries are never deleted.",
      },
      {
        target: "audit-backup",
        title: "Its own backup",
        description:
          "Every finished day is saved to its own file by itself, apart from Backup & Restore. You can save, download or restore a day here too.",
      },
    ],
    []
  );
  usePageTour(tourSteps);

  function pick(from: string, to: string) {
    setPeriod({ from, to });
    setLimit(PAGE);
  }

  async function run(action: () => Promise<string>, day: string | null = null) {
    setMessage(null);
    setBusyDay(day);
    try {
      setMessage({ tone: "success", text: await action() });
    } catch (err) {
      setMessage({ tone: "error", text: extractErrorMessage(err) });
    } finally {
      setBusyDay(null);
    }
  }

  const backUpDays = (from: string, to: string, day: string | null = null) =>
    run(async () => {
      const res = await backUp.mutateAsync({ from, to });
      const parts = [`${res.saved} day${res.saved === 1 ? "" : "s"} saved to the audit backup.`];
      if (res.kept > 0) {
        parts.push(
          `${res.kept} day${res.kept === 1 ? " has" : "s have"} more entries in the saved file than here, so the file was kept: use Restore.`
        );
      }
      if (res.days.length === 0) return "There were no entries to save in that period.";
      return parts.join(" ");
    }, day);

  async function downloadDay(date: string, saved: boolean) {
    setMessage(null);
    try {
      saveBlob(await auditApi.dayFile(date, saved), `audit-${date}.json`);
    } catch (err) {
      setMessage({ tone: "error", text: extractErrorMessage(err) });
    }
  }

  const restoreMessage = (r: { added: number; alreadyThere: number; skipped: number }) =>
    `${r.added} entr${r.added === 1 ? "y" : "ies"} added, ${r.alreadyThere} already there${r.skipped ? `, ${r.skipped} could not be read` : ""}.`;

  async function onRestoreDay(date: string) {
    const ok = await confirmDialog({
      title: `Restore ${formatDay(date, false)} from its backup?`,
      message: "Entries of that day that are missing here are added back. Nothing that is already here is changed or removed.",
      confirmLabel: "Restore",
      tone: "primary",
    });
    if (ok) await run(async () => restoreMessage(await restoreDay.mutateAsync(date)), date);
  }

  async function onFile(file: File | undefined) {
    if (!file) return;
    if (file.size > MAX_FILE_BYTES) {
      setMessage({ tone: "error", text: "That file is too big. Day files are small: choose one saved from this page." });
      return;
    }
    let content: unknown;
    try {
      content = JSON.parse(await file.text());
    } catch {
      setMessage({ tone: "error", text: "That is not a day file saved from this page (it is not valid JSON)." });
      return;
    }
    const ok = await confirmDialog({
      title: "Restore audit entries from this file?",
      message: "Entries that are missing here are added back, each with its own time. Nothing that is already here is changed or removed.",
      confirmLabel: "Restore",
      tone: "primary",
    });
    if (ok) await run(async () => restoreMessage(await restoreFile.mutateAsync(content)));
  }

  return (
    <div className="mx-auto flex w-full max-w-7xl flex-col gap-5 sm:gap-6">
      <PageHeader
        title="Audit Log"
        description={
          <>
            A permanent record of sensitive staff actions, one business day at a time. Entries are never deleted. Each
            finished day is also saved to its own backup file, apart from Backup &amp; Restore.
          </>
        }
      />

      <Card data-tour="audit-backup">
        <div className="mb-3 flex flex-wrap gap-1.5" role="group" aria-label="Period">
          {presets.map((p) => {
            const active = p.from === period.from && p.to === period.to;
            return (
              <button
                key={p.label}
                type="button"
                aria-pressed={active}
                onClick={() => pick(p.from, p.to)}
                className={`min-h-[36px] rounded-full border px-3 text-sm font-medium ${
                  active
                    ? "border-orange-300 bg-orange-50 text-orange-800"
                    : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                }`}
              >
                {p.label}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-end gap-3">
          <label className="flex flex-col text-sm font-medium text-slate-700">
            From
            <Input
              id="audit-from"
              className="mt-1 !w-40"
              type="date"
              value={period.from}
              max={period.to || undefined}
              onChange={(e) => e.target.value && pick(e.target.value, period.to)}
            />
          </label>
          <label className="flex flex-col text-sm font-medium text-slate-700">
            To
            <Input
              id="audit-to"
              className="mt-1 !w-40"
              type="date"
              value={period.to}
              min={period.from || undefined}
              onChange={(e) => e.target.value && pick(period.from, e.target.value)}
            />
          </label>
          <label className="flex flex-col text-sm font-medium text-slate-700">
            Who
            <Select
              id="audit-actor"
              className="mt-1 !w-40"
              value={actor}
              onChange={(e) => {
                setActor(e.target.value);
                setLimit(PAGE);
              }}
            >
              <option value="">Everyone</option>
              {actor && !actors.includes(actor) && <option value={actor}>{actor}</option>}
              {actors.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </Select>
          </label>
          <label className="flex flex-col text-sm font-medium text-slate-700">
            Action
            <Select
              id="audit-action"
              className="mt-1 !w-48"
              value={action}
              onChange={(e) => {
                setAction(e.target.value);
                setLimit(PAGE);
              }}
            >
              <option value="">All actions</option>
              {action && !actions.includes(action) && <option value={action}>{action}</option>}
              {actions.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </Select>
          </label>
          {filtered && (
            <Button
              variant="secondary"
              onClick={() => {
                setActor("");
                setAction("");
              }}
            >
              Clear filters
            </Button>
          )}
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3">
          {canEdit && (
            <Button
              type="button"
              icon={DatabaseBackup}
              disabled={!storage || days.length === 0}
              loading={backUp.isPending && busyDay === null}
              onClick={() => backUpDays(period.from, period.to)}
            >
              Back up these days
            </Button>
          )}
          <ExcelButton fileName="audit-log" label="Excel" disabled={entries.length === 0} sheets={() => [entrySheet(entries)]} />
          {canEdit && (
            <>
              <Button type="button" variant="secondary" icon={Upload} onClick={() => fileInput.current?.click()}>
                Restore from file
              </Button>
              <input
                ref={fileInput}
                type="file"
                accept=".json,application/json"
                className="sr-only"
                aria-label="Audit day file to restore"
                tabIndex={-1}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  void onFile(file);
                }}
              />
            </>
          )}
          {data && (
            <p className="ml-auto text-sm text-slate-600">
              {data.total} entr{data.total === 1 ? "y" : "ies"} in {days.length} day{days.length === 1 ? "" : "s"}
              {needsBackup > 0 && <span className="text-amber-700"> · {needsBackup} not up to date in the backup</span>}
            </p>
          )}
        </div>
        {!storage && (
          <p className="mt-2 text-xs text-slate-500">
            This host cannot keep files on the server, so days are not saved by themselves. Use Download on a day to keep its file.
          </p>
        )}
      </Card>

      {message && <Alert tone={message.tone}>{message.text}</Alert>}
      {audit.error && <Alert tone="error">{extractErrorMessage(audit.error)}</Alert>}

      <div className="flex flex-col gap-3" data-tour="audit-log">
        {audit.isLoading ? (
          <Skeleton className="h-40 w-full" />
        ) : days.length === 0 ? (
          <Card>
            <EmptyState title="No recorded actions in this period" />
          </Card>
        ) : (
          days.map((day, index) => {
            const rows = byDay.get(day.date) ?? NO_ENTRIES;
            const expanded = open[day.date] ?? index < 2;
            const status = STATUS[day.status];
            const busy = busyDay === day.date;
            return (
              <Card key={day.date} className="!p-0">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3">
                  <button
                    type="button"
                    aria-expanded={expanded}
                    onClick={() => setOpen((o) => ({ ...o, [day.date]: !expanded }))}
                    className="flex min-h-[36px] items-center gap-1.5 text-left text-sm font-semibold text-slate-900"
                  >
                    {expanded ? <ChevronDown size={16} aria-hidden="true" /> : <ChevronRight size={16} aria-hidden="true" />}
                    {formatDay(day.date)}
                  </button>
                  <span className="text-xs text-slate-500">
                    {day.count} entr{day.count === 1 ? "y" : "ies"}
                  </span>
                  <Badge tone={status.tone} dot>
                    {status.label}
                    {day.saved && day.status === "saved" ? ` · ${formatSavedAt(day.saved.savedAt)}` : ""}
                  </Badge>
                  <div className="ml-auto flex flex-wrap items-center gap-1.5">
                    {canEdit && storage && day.status !== "saved" && day.status !== "missing" && (
                      <Button size="sm" variant="secondary" icon={DatabaseBackup} loading={busy && backUp.isPending} onClick={() => backUpDays(day.date, day.date, day.date)}>
                        Back up
                      </Button>
                    )}
                    {canEdit && day.status === "missing" && (
                      <Button size="sm" variant="secondary" icon={RotateCcw} loading={busy} onClick={() => onRestoreDay(day.date)}>
                        Restore
                      </Button>
                    )}
                    {day.count > 0 && (
                      <Button size="sm" variant="ghost" icon={Download} onClick={() => downloadDay(day.date, false)}>
                        Download
                      </Button>
                    )}
                    {day.saved && (
                      <Button size="sm" variant="ghost" icon={Download} onClick={() => downloadDay(day.date, true)}>
                        Saved copy
                      </Button>
                    )}
                  </div>
                </div>
                {day.status === "missing" && (
                  <p className="border-t border-slate-100 px-4 py-2 text-xs text-red-700">
                    The saved file has {day.saved?.entries} entries but only {day.count} are here. Restore adds the missing ones
                    back; the file is not replaced.
                  </p>
                )}
                {expanded && (
                  <div className="border-t border-slate-100 px-4 py-3">
                    {rows.length > 0 ? (
                      <EntryRows entries={rows} />
                    ) : (
                      <p className="py-2 text-sm text-slate-500">
                        {filtered && day.count > 0
                          ? "No entries of this day match the filters."
                          : day.count > 0
                            ? "Not loaded yet: show more entries below."
                            : "No entries in the database for this day."}
                      </p>
                    )}
                  </div>
                )}
              </Card>
            );
          })
        )}
        {data && data.total > entries.length && limit < 2000 && (
          <div className="text-center">
            <Button variant="secondary" loading={audit.isFetching} onClick={() => setLimit((n) => Math.min(2000, n + PAGE))}>
              Show more ({data.total - entries.length} left)
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
