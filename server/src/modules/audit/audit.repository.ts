import { FilterQuery, Types } from "mongoose";

import AuditArchive, { AuditArchiveTrigger, IAuditArchive } from "../../models/AuditArchive";
import AuditLog, { IAuditLog } from "../../models/AuditLog";
import Restaurant from "../../models/Restaurant";

export interface AuditFilter {
  start: Date;
  end: Date;
  actor?: string;
  action?: string;
}

/**
 * Reading and the append-only restore of the audit log, plus the records of its day files. There is no delete here, on
 * purpose: nothing may remove an audit entry or a saved day.
 */
export class AuditRepository {
  constructor(readonly restaurantId: string) {}

  private scoped<T>(filter: FilterQuery<T> = {}): FilterQuery<T> {
    return { ...filter, restaurantId: this.restaurantId } as FilterQuery<T>;
  }

  private entryFilter(f: AuditFilter): FilterQuery<IAuditLog> {
    return this.scoped<IAuditLog>({
      createdAt: { $gte: f.start, $lt: f.end },
      ...(f.actor && { actorName: f.actor }),
      ...(f.action && { action: f.action }),
    });
  }

  findRestaurant() {
    return Restaurant.findById(this.restaurantId).select("dayEndTime timezone key name");
  }

  list(filter: AuditFilter, limit: number) {
    return AuditLog.find(this.entryFilter(filter)).sort({ createdAt: -1, _id: -1 }).limit(limit).lean();
  }

  count(filter: AuditFilter) {
    return AuditLog.countDocuments(this.entryFilter(filter));
  }

  /** Who made entries, or which actions were recorded, in the period. */
  distinct(field: "actorName" | "action", start: Date, end: Date): Promise<string[]> {
    return AuditLog.distinct(field, this.scoped<IAuditLog>({ createdAt: { $gte: start, $lt: end } }));
  }

  /** How many entries fall in each day, given the start of every day and the end of the last (so n + 1 moments). */
  async dayCounts(boundaries: Date[]): Promise<number[]> {
    const counts = new Array<number>(boundaries.length - 1).fill(0);
    const rows = await AuditLog.aggregate<{ _id: Date; count: number }>([
      {
        $match: {
          restaurantId: new Types.ObjectId(this.restaurantId),
          createdAt: { $gte: boundaries[0], $lt: boundaries[boundaries.length - 1] },
        },
      },
      { $bucket: { groupBy: "$createdAt", boundaries, output: { count: { $sum: 1 } } } },
    ]);
    const index = new Map(boundaries.map((b, i) => [b.getTime(), i]));
    for (const row of rows) {
      const i = index.get(new Date(row._id).getTime());
      if (i !== undefined && i < counts.length) counts[i] = row.count;
    }
    return counts;
  }

  /** Every entry of a period, oldest first: what a day's file holds. */
  entriesBetween(start: Date, end: Date) {
    return AuditLog.find(this.scoped<IAuditLog>({ createdAt: { $gte: start, $lt: end } }))
      .sort({ createdAt: 1, _id: 1 })
      .lean();
  }

  async firstEntryAt(): Promise<Date | null> {
    const first = await AuditLog.findOne(this.scoped<IAuditLog>()).sort({ createdAt: 1 }).select("createdAt").lean();
    return first?.createdAt ?? null;
  }

  async existingIds(ids: Types.ObjectId[]): Promise<Set<string>> {
    const found = await AuditLog.find(this.scoped<IAuditLog>({ _id: { $in: ids } }))
      .select("_id")
      .lean();
    return new Set(found.map((e) => String(e._id)));
  }

  /** Adds entries as they were (their own times), through the collection so no timestamp is rewritten. */
  async insertRestored(docs: Record<string, unknown>[]): Promise<number> {
    if (docs.length === 0) return 0;
    const result = await AuditLog.collection.insertMany(docs, { ordered: false });
    return result.insertedCount;
  }

  findArchive(businessDate: string) {
    return AuditArchive.findOne(this.scoped<IAuditArchive>({ businessDate })).lean();
  }

  archivesBetween(from: string, to: string) {
    return AuditArchive.find(this.scoped<IAuditArchive>({ businessDate: { $gte: from, $lte: to } })).lean();
  }

  saveArchive(
    businessDate: string,
    data: {
      entries: number;
      sizeBytes: number;
      storedAs: string;
      trigger: AuditArchiveTrigger;
      firstAt: Date | null;
      lastAt: Date | null;
    }
  ) {
    return AuditArchive.findOneAndUpdate(
      this.scoped<IAuditArchive>({ businessDate }),
      { $set: data, $setOnInsert: { restaurantId: this.restaurantId, businessDate } },
      { upsert: true, new: true }
    ).lean();
  }
}
