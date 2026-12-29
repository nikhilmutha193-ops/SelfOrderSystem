import Restaurant from "../../models/Restaurant";
import { isBackupStorageAvailable } from "../../utils/backupService";
import { describeError, logger } from "../../utils/logger";
import { archivePendingDays } from "./audit.service";

const HOUR_MS = 60 * 60 * 1000;
const FIRST_RUN_DELAY_MS = 60 * 1000;

/** One pass over every restaurant: saves finished business days to the audit backup. Nothing is ever deleted. */
export async function runAuditArchive(options: { fullScan: boolean; now?: Date }): Promise<void> {
  if (!isBackupStorageAvailable()) return;
  const restaurants = await Restaurant.find({}).select("_id key");
  for (const restaurant of restaurants) {
    try {
      const saved = await archivePendingDays(String(restaurant._id), options);
      if (saved > 0) logger.info("audit-archive: saved days", { restaurantKey: restaurant.key, saved });
    } catch (err) {
      logger.error("audit-archive: failed", { restaurantKey: restaurant.key, ...describeError(err) });
    }
  }
}

/**
 * Each hour the last week's finished days are checked; the first run and then once a day the whole history is, so days
 * missed while the server was off, and an older log that was never saved, are caught up (a month at a time).
 * Runs on the long-lived server only; on a host without a long-running process use Back up on the Audit Log page.
 */
export function initAuditArchiveScheduler(): void {
  let lastFullScan = 0;
  const tick = () => {
    const fullScan = Date.now() - lastFullScan >= 24 * HOUR_MS;
    if (fullScan) lastFullScan = Date.now();
    runAuditArchive({ fullScan }).catch((err) => logger.error("audit-archive: tick failed", describeError(err)));
  };
  setTimeout(tick, FIRST_RUN_DELAY_MS);
  setInterval(tick, HOUR_MS);
}
