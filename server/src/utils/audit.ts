import { Request } from "express";

import Admin from "../models/Admin";
import AuditLog from "../models/AuditLog";
import { describeError, logger } from "./logger";

export type AuditActor = Pick<Request, "auth" | "admin" | "restaurantId">;

export async function writeAudit(req: AuditActor, action: string, summary: string): Promise<void> {
  try {
    let actorName = "system";
    const actorId = req.auth?.id;
    if (req.admin?.username) {
      actorName = req.admin.username;
    } else if (actorId) {
      const admin = await Admin.findById(actorId).select("username");
      if (admin) actorName = admin.username;
    }
    await AuditLog.create({ restaurantId: req.restaurantId, actorName, actorId, action, summary });
  } catch (err) {
    logger.error("audit: failed to record", { action, ...describeError(err) });
  }
}

/**
 * Records something done by someone who is not signed in through a token (a sign-in itself), or by a kitchen account:
 * the actor is named directly. `actorId` is only kept for an admin account. Best-effort like `writeAudit`.
 */
export async function writeAuditAs(
  restaurantId: string,
  actor: { name: string; adminId?: string },
  action: string,
  summary: string
): Promise<void> {
  try {
    await AuditLog.create({
      restaurantId,
      actorName: actor.name,
      ...(actor.adminId ? { actorId: actor.adminId } : {}),
      action,
      summary,
    });
  } catch (err) {
    logger.error("audit: failed to record", { action, ...describeError(err) });
  }
}
