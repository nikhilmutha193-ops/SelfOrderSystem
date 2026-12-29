import { z } from "zod";

import { blankToUndefined } from "../../core/validate";

const businessDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, { error: "Dates must be in YYYY-MM-DD format" });

/** The audit log of a period of business days (the last 30 when no dates are given), newest first. */
export const auditListQuery = z.object({
  from: blankToUndefined(businessDate),
  to: blankToUndefined(businessDate),
  actor: blankToUndefined(z.string().trim().max(60)),
  action: blankToUndefined(z.string().trim().max(60)),
  limit: blankToUndefined(z.coerce.number().int().min(1).max(2000)),
});

/** Saves the days of a period (a single day when both dates are the same) to the audit log's own backup. */
export const archiveBody = z.object({ from: businessDate, to: businessDate });

export const dateParams = z.object({ date: businessDate });

export const downloadQuery = z.object({ saved: blankToUndefined(z.enum(["1", "true"])) });

export type AuditListQuery = z.output<typeof auditListQuery>;
export type ArchiveInput = z.output<typeof archiveBody>;
