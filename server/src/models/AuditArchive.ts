import { model, Schema, Types } from "mongoose";

export type AuditArchiveTrigger = "manual" | "scheduled";

/**
 * One saved copy of a business day's audit log: the file in storage (`storedAs`) and what it holds. The audit log has its
 * own day-by-day backup, kept apart from Backup & Restore on purpose: it is not in that backup, not in its reset list and
 * not pruned with its 30 copies, and nothing deletes these records or their files.
 */
export interface IAuditArchive {
  _id: Types.ObjectId;
  restaurantId: Types.ObjectId;
  /** The business date the file covers, "YYYY-MM-DD". */
  businessDate: string;
  entries: number;
  sizeBytes: number;
  storedAs: string;
  trigger: AuditArchiveTrigger;
  firstAt: Date | null;
  lastAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const auditArchiveSchema = new Schema<IAuditArchive>(
  {
    restaurantId: { type: Schema.Types.ObjectId, ref: "Restaurant", required: true },
    businessDate: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    entries: { type: Number, required: true, min: 0 },
    sizeBytes: { type: Number, required: true, min: 0 },
    storedAs: { type: String, required: true },
    trigger: { type: String, enum: ["manual", "scheduled"], required: true },
    firstAt: { type: Date, default: null },
    lastAt: { type: Date, default: null },
  },
  { timestamps: true }
);

// One file per business day: saving a day again replaces its file and this record.
auditArchiveSchema.index({ restaurantId: 1, businessDate: 1 }, { unique: true });

export default model<IAuditArchive>("AuditArchive", auditArchiveSchema);
