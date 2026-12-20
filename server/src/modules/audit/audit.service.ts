import { Types } from "mongoose";

import { RequestContext } from "../../core/context";
import { IAuditArchive } from "../../models/AuditArchive";
import { IAuditLog } from "../../models/AuditLog";
import { writeAudit } from "../../utils/audit";
import { isBackupStorageAvailable } from "../../utils/backupService";
import { businessDateLabel, getBusinessDayRangeForDate } from "../../utils/businessDay";
import { addDays, resolvePeriod, ReportPeriod } from "../../utils/dateRange";
import { HttpError } from "../../utils/httpError";
import { getObject, putObject } from "../../utils/objectStore";
import { ArchiveInput, AuditListQuery } from "./audit.schema";
import { AuditRepository } from "./audit.repository";

/**
 * The audit log is a permanent record. Nothing here (or anywhere else) deletes an entry: there is no expiry, it is not in
 * Backup & Restore's reset list, and its day files are never pruned. It has its own backup, one file per business day,
 * saved to the private storage next to the other backups (`<restaurant id>/audit/audit-<date>.json`).
 */
const RESTORE_MAX_ENTRIES = 20_000;
/** What the scheduler saves in one run, so a long history is caught up over a few runs instead of one long one. */
const MAX_DAYS_PER_RUN = 31;
const CATCH_UP_WINDOW_DAYS = 366;

type RestaurantInfo = { dayEndTime?: string; timezone?: string; key?: string; name?: string } | null;
type ArchiveRecord = Pick<IAuditArchive, "businessDate" | "entries" | "sizeBytes" | "trigger" | "storedAs" | "updatedAt">;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const STORAGE_UNAVAILABLE =
  "Saving the audit backup on the server isn't available on this host (its storage is read-only). Use Download on a day to keep its file.";

/** Where a day's file is kept; the name only holds the date, so it can never point anywhere else. */
const storedName = (restaurantId: string, date: string) => `${restaurantId}/audit/audit-${date}.json`;

/** The period to show: the two dates asked for, else the last 30 business days. */
function periodOf(query: { from?: string; to?: string }, restaurant: RestaurantInfo): ReportPeriod & { end: Date } {
  let { from, to } = query;
  if (!from && !to) {
    to = businessDateLabel(new Date(), restaurant?.dayEndTime, restaurant?.timezone);
    from = addDays(to, -29);
  }
  const period = resolvePeriod({ from, to }, restaurant);
  return { ...period, end: period.end! };
}

/** The start of every business date and, last, the end of the final one: n + 1 moments for n days. */
function dayBoundaries(dates: string[], restaurant: RestaurantInfo): Date[] {
  const zone = [restaurant?.dayEndTime, restaurant?.timezone] as const;
  const starts = dates.map((date) => getBusinessDayRangeForDate(date, ...zone).start);
  return [...starts, getBusinessDayRangeForDate(dates[dates.length - 1], ...zone).end];
}

/** Which of the days (given their boundaries) a moment falls in; the last start that is not after it. */
function dayIndexOf(at: Date, boundaries: Date[]): number {
  let low = 0;
  let high = boundaries.length - 2;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (boundaries[mid].getTime() <= at.getTime()) low = mid;
    else high = mid - 1;
  }
  return low;
}

/**
 * Where a day stands against its saved file: `saved` (same number of entries), `changed` (entries were added after it
 * was saved), `missing` (the database holds fewer entries than the file: restore from it) or `not-saved`.
 */
function dayStatus(count: number, archive: ArchiveRecord | undefined): "saved" | "changed" | "missing" | "not-saved" {
  if (!archive) return "not-saved";
  if (archive.entries === count) return "saved";
  return archive.entries < count ? "changed" : "missing";
}

const savedView = (archive: ArchiveRecord | undefined) =>
  archive
    ? { entries: archive.entries, sizeBytes: archive.sizeBytes, savedAt: archive.updatedAt, trigger: archive.trigger }
    : null;

const entryView = (entry: IAuditLog, date: string) => ({
  _id: entry._id,
  actorName: entry.actorName,
  action: entry.action,
  summary: entry.summary,
  createdAt: entry.createdAt,
  date,
});

/**
 * The audit log of a period, newest first, with what the screen needs to manage it day by day: how many entries each
 * business day has and whether its backup file is up to date. `total` counts every entry that matches the filters;
 * `entries` is only the newest `limit` of them.
 */
export async function listAudit(ctx: RequestContext, query: AuditListQuery) {
  const repo = new AuditRepository(ctx.restaurantId);
  const restaurant = await repo.findRestaurant();
  const period = periodOf(query, restaurant);
  const boundaries = dayBoundaries(period.dates, restaurant);
  const filter = { start: period.start, end: period.end, actor: query.actor, action: query.action };

  const [entries, total, counts, actors, actions, archives] = await Promise.all([
    repo.list(filter, query.limit ?? 200),
    repo.count(filter),
    repo.dayCounts(boundaries),
    repo.distinct("actorName", period.start, period.end),
    repo.distinct("action", period.start, period.end),
    repo.archivesBetween(period.from, period.to),
  ]);
  const archiveOf = new Map(archives.map((a) => [a.businessDate, a]));

  const days = period.dates
    .map((date, i) => ({ date, count: counts[i], archive: archiveOf.get(date) }))
    .filter((day) => day.count > 0 || day.archive)
    .map((day) => ({
      date: day.date,
      count: day.count,
      status: dayStatus(day.count, day.archive),
      saved: savedView(day.archive),
    }))
    .reverse();

  return {
    from: period.from,
    to: period.to,
    entries: entries.map((e) => entryView(e, period.dates[dayIndexOf(e.createdAt, boundaries)])),
    total,
    days,
    actors: actors.sort((a, b) => a.localeCompare(b)),
    actions: actions.sort((a, b) => a.localeCompare(b)),
    storage: { available: isBackupStorageAvailable() },
  };
}

function dayFile(restaurant: RestaurantInfo, date: string, entries: IAuditLog[]) {
  return {
    meta: {
      type: "audit-log-day",
      version: 1,
      restaurantKey: restaurant?.key,
      restaurantName: restaurant?.name,
      businessDate: date,
      exportedAt: new Date().toISOString(),
      entries: entries.length,
    },
    entries: entries.map((e) => ({
      _id: String(e._id),
      actorName: e.actorName,
      ...(e.actorId && { actorId: String(e.actorId) }),
      action: e.action,
      summary: e.summary,
      createdAt: e.createdAt.toISOString(),
    })),
  };
}

type DayResult = { date: string; status: "saved" | "empty" | "kept"; entries: number };

/**
 * Writes one business day's file and its record. A day with no entries has nothing to save, and a saved file is never
 * replaced by one with fewer entries (that would lose what the file still holds): it is kept and the day shows as missing.
 */
async function saveDay(
  repo: AuditRepository,
  restaurant: RestaurantInfo,
  date: string,
  trigger: "manual" | "scheduled"
): Promise<DayResult> {
  const { start, end } = getBusinessDayRangeForDate(date, restaurant?.dayEndTime, restaurant?.timezone);
  const entries = await repo.entriesBetween(start, end);
  if (entries.length === 0) return { date, status: "empty", entries: 0 };
  const existing = await repo.findArchive(date);
  if (existing && existing.entries > entries.length) return { date, status: "kept", entries: existing.entries };

  const json = JSON.stringify(dayFile(restaurant, date, entries), null, 2);
  const storedAs = storedName(repo.restaurantId, date);
  await putObject("backups", storedAs, Buffer.from(json, "utf-8"), "application/json");
  await repo.saveArchive(date, {
    entries: entries.length,
    sizeBytes: Buffer.byteLength(json),
    storedAs,
    trigger,
    firstAt: entries[0].createdAt,
    lastAt: entries[entries.length - 1].createdAt,
  });
  return { date, status: "saved", entries: entries.length };
}

/** Saves every business day of a period that has entries to the audit backup (a day already saved is saved again). */
export async function backUpDays(ctx: RequestContext, input: ArchiveInput) {
  if (!isBackupStorageAvailable()) throw new HttpError(503, STORAGE_UNAVAILABLE);
  const repo = new AuditRepository(ctx.restaurantId);
  const restaurant = await repo.findRestaurant();
  const period = resolvePeriod({ from: input.from, to: input.to }, restaurant);
  const counts = await repo.dayCounts(dayBoundaries(period.dates, restaurant));
  const withEntries = period.dates.filter((_, i) => counts[i] > 0);
  // Recorded first, so the entry is in the day's file and the day does not show as changed straight away.
  await writeAudit(
    ctx,
    "audit.backup",
    withEntries.length === 1
      ? `Saved the audit log of ${withEntries[0]} to the audit backup`
      : `Saved the audit log of ${withEntries.length} days (${period.from} to ${period.to}) to the audit backup`
  );
  const days: DayResult[] = [];
  for (const date of withEntries) days.push(await saveDay(repo, restaurant, date, "manual"));
  return {
    days,
    saved: days.filter((d) => d.status === "saved").length,
    kept: days.filter((d) => d.status === "kept").length,
  };
}

/** The file of one business day, built from the database now, or the saved copy (`saved`). */
export async function downloadDay(ctx: RequestContext, date: string, saved: boolean) {
  const repo = new AuditRepository(ctx.restaurantId);
  const restaurant = await repo.findRestaurant();
  resolvePeriod({ from: date, to: date }, restaurant);
  const filename = `audit-${restaurant?.key ?? "log"}-${date}.json`;
  if (saved) {
    const archive = await repo.findArchive(date);
    if (!archive) throw new HttpError(404, `${date} has not been saved to the audit backup`);
    return { filename, json: await readSaved(archive.storedAs) };
  }
  const { start, end } = getBusinessDayRangeForDate(date, restaurant?.dayEndTime, restaurant?.timezone);
  const entries = await repo.entriesBetween(start, end);
  if (entries.length === 0) throw new HttpError(404, `There are no audit entries on ${date}`);
  return { filename, json: JSON.stringify(dayFile(restaurant, date, entries), null, 2) };
}

async function readSaved(storedAs: string): Promise<string> {
  try {
    return (await getObject("backups", storedAs)).toString("utf-8");
  } catch {
    throw new HttpError(404, "The saved file is no longer in storage");
  }
}

const textOf = (value: unknown, max: number): string | null =>
  typeof value === "string" && value.trim() && value.length <= max ? value : null;

/**
 * Puts the entries of an audit file back, each as it was (its own time). Only entries the database does not have are
 * added: this never changes or removes an entry that is there, so a restore cannot lose anything.
 */
export async function restoreEntries(ctx: RequestContext, file: unknown) {
  const list = Array.isArray(file) ? file : isRecord(file) && Array.isArray(file.entries) ? file.entries : null;
  if (!list) throw new HttpError(400, "That is not an audit log file. Use a day file saved from the Audit Log page.");
  if (list.length > RESTORE_MAX_ENTRIES) {
    throw new HttpError(400, `A file can hold at most ${RESTORE_MAX_ENTRIES} entries. Restore it in parts.`);
  }
  const repo = new AuditRepository(ctx.restaurantId);
  const restaurantId = new Types.ObjectId(ctx.restaurantId);

  const valid = new Map<string, Record<string, unknown>>();
  let skipped = 0;
  for (const raw of list) {
    const e = isRecord(raw) ? raw : null;
    const id = e && typeof e._id === "string" && Types.ObjectId.isValid(e._id) ? e._id : null;
    const actorName = e && textOf(e.actorName, 100);
    const action = e && textOf(e.action, 100);
    const summary = e && textOf(e.summary, 4000);
    const at = e && typeof e.createdAt === "string" ? new Date(e.createdAt) : null;
    if (!e || !id || !actorName || !action || !summary || !at || Number.isNaN(at.getTime())) {
      skipped += 1;
      continue;
    }
    if (valid.has(id)) continue;
    valid.set(id, {
      _id: new Types.ObjectId(id),
      restaurantId,
      actorName,
      ...(typeof e.actorId === "string" && Types.ObjectId.isValid(e.actorId) && { actorId: new Types.ObjectId(e.actorId) }),
      action,
      summary,
      createdAt: at,
      updatedAt: at,
    });
  }
  if (valid.size === 0) throw new HttpError(400, "No audit entries could be read from that file.");

  const there = await repo.existingIds(Array.from(valid.values(), (d) => d._id as Types.ObjectId));
  const missing = Array.from(valid.entries())
    .filter(([id]) => !there.has(id))
    .map(([, doc]) => doc);
  let added = 0;
  try {
    added = await repo.insertRestored(missing);
  } catch (err) {
    // Two restores at once: an entry the other one just added is "already there", the rest went in.
    const result = (err as { result?: { insertedCount?: number }; code?: number });
    if (result.code !== 11000 && !result.result) throw err;
    added = result.result?.insertedCount ?? 0;
  }
  await writeAudit(
    ctx,
    "audit.restore",
    `Restored ${added} audit entr${added === 1 ? "y" : "ies"} from a file (${valid.size - added} were already there)`
  );
  return { added, alreadyThere: valid.size - added, skipped };
}

/** Puts back the entries of a day's saved copy that the database no longer has. */
export async function restoreDay(ctx: RequestContext, date: string) {
  const archive = await new AuditRepository(ctx.restaurantId).findArchive(date);
  if (!archive) throw new HttpError(404, `${date} has not been saved to the audit backup`);
  return restoreEntries(ctx, JSON.parse(await readSaved(archive.storedAs)));
}

/**
 * What the scheduler does for one restaurant: saves finished business days that have no file yet, or have more entries
 * than their file. `fullScan` looks at the whole history, oldest first (the first run after an upgrade catches up a
 * little at a time); otherwise only the last week. Today is left for the manual button, since it is not over yet.
 * Returns how many days were saved.
 */
export async function archivePendingDays(
  restaurantId: string,
  { fullScan, now = new Date() }: { fullScan: boolean; now?: Date }
): Promise<number> {
  const repo = new AuditRepository(restaurantId);
  const restaurant = await repo.findRestaurant();
  const yesterday = addDays(businessDateLabel(now, restaurant?.dayEndTime, restaurant?.timezone), -1);
  let from = addDays(yesterday, -6);
  if (fullScan) {
    const first = await repo.firstEntryAt();
    if (!first) return 0;
    from = businessDateLabel(first, restaurant?.dayEndTime, restaurant?.timezone);
  }

  let saved = 0;
  for (let windowStart = from; windowStart <= yesterday && saved < MAX_DAYS_PER_RUN; ) {
    const last = addDays(windowStart, CATCH_UP_WINDOW_DAYS - 1);
    const windowEnd = last < yesterday ? last : yesterday;
    const period = resolvePeriod({ from: windowStart, to: windowEnd }, restaurant);
    const [counts, archives] = await Promise.all([
      repo.dayCounts(dayBoundaries(period.dates, restaurant)),
      repo.archivesBetween(period.from, period.to),
    ]);
    const archiveOf = new Map(archives.map((a) => [a.businessDate, a]));
    for (let i = 0; i < period.dates.length && saved < MAX_DAYS_PER_RUN; i += 1) {
      const date = period.dates[i];
      const archive = archiveOf.get(date);
      if (counts[i] > 0 && (!archive || archive.entries < counts[i])) {
        const result = await saveDay(repo, restaurant, date, "scheduled");
        if (result.status === "saved") saved += 1;
      }
    }
    windowStart = addDays(windowEnd, 1);
  }
  return saved;
}
