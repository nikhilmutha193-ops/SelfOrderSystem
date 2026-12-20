import { Types } from "mongoose";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import AuditArchive from "../src/models/AuditArchive";
import AuditLog from "../src/models/AuditLog";
import Restaurant from "../src/models/Restaurant";
import { runAuditArchive } from "../src/modules/audit/audit.scheduler";
import { archivePendingDays } from "../src/modules/audit/audit.service";
import { deleteObject } from "../src/utils/objectStore";
import { createWorld, World } from "./fixtures";

let world: World;

const IST = "+05:30";
const at = (local: string) => new Date(`${local}${IST}`);

async function entry(local: string, summary = "entry") {
  const createdAt = at(local);
  await AuditLog.collection.insertOne({
    restaurantId: new Types.ObjectId(world.restaurantId),
    actorName: "owner",
    action: "order.pay",
    summary,
    createdAt,
    updatedAt: createdAt,
  });
}

async function clearSaved() {
  for (const archive of await AuditArchive.find({}).lean()) await deleteObject("backups", archive.storedAs);
  await AuditArchive.deleteMany({});
}

const saved = async () =>
  (await AuditArchive.find({ restaurantId: world.restaurantId }).sort({ businessDate: 1 }).lean()).map((a) => a.businessDate);

beforeAll(async () => {
  world = await createWorld();
  await Restaurant.updateOne({ _id: world.restaurantId }, { $set: { dayEndTime: "04:00", timezone: "Asia/Kolkata" } });
});

beforeEach(async () => {
  await clearSaved();
  await AuditLog.collection.deleteMany({});
});

afterAll(clearSaved);

describe("saving finished days by itself", () => {
  it("saves every finished day that has entries, never today, and saves nothing twice", async () => {
    await entry("2026-01-10T09:00:00");
    await entry("2026-01-10T11:00:00");
    await entry("2026-01-12T10:00:00");
    await entry("2026-01-13T09:00:00", "today");
    const now = at("2026-01-13T10:00:00");

    expect(await archivePendingDays(world.restaurantId, { fullScan: true, now })).toBe(2);
    expect(await saved()).toEqual(["2026-01-10", "2026-01-12"]);
    const records = await AuditArchive.find({}).sort({ businessDate: 1 }).lean();
    expect(records.map((r) => [r.entries, r.trigger])).toEqual([
      [2, "scheduled"],
      [1, "scheduled"],
    ]);
    // Nothing changed: nothing is written again.
    expect(await archivePendingDays(world.restaurantId, { fullScan: true, now })).toBe(0);

    // The next day, yesterday's entries are saved too.
    expect(await archivePendingDays(world.restaurantId, { fullScan: false, now: at("2026-01-14T10:00:00") })).toBe(1);
    expect(await saved()).toEqual(["2026-01-10", "2026-01-12", "2026-01-13"]);
  });

  it("counts a day by the restaurant's business day, not the calendar", async () => {
    // 2 am on the 11th is the 10th's business day, so on the morning of the 11th (before 4 am) the 10th is not over.
    await entry("2026-01-10T09:00:00");
    await entry("2026-01-11T02:00:00");
    expect(await archivePendingDays(world.restaurantId, { fullScan: true, now: at("2026-01-11T03:00:00") })).toBe(0);
    expect(await archivePendingDays(world.restaurantId, { fullScan: true, now: at("2026-01-11T05:00:00") })).toBe(1);
    expect((await AuditArchive.findOne({ businessDate: "2026-01-10" }).lean())!.entries).toBe(2);
  });

  it("saves a day again when entries were added to it, but never with fewer entries than its file", async () => {
    await entry("2026-01-10T09:00:00");
    const now = at("2026-01-12T10:00:00");
    await archivePendingDays(world.restaurantId, { fullScan: true, now });
    await entry("2026-01-10T20:00:00", "late");
    expect(await archivePendingDays(world.restaurantId, { fullScan: true, now })).toBe(1);
    expect((await AuditArchive.findOne({ businessDate: "2026-01-10" }).lean())!.entries).toBe(2);

    // Entries gone from the database: the saved file keeps what it has and is left alone.
    await AuditLog.collection.deleteOne({ summary: "late" });
    expect(await archivePendingDays(world.restaurantId, { fullScan: true, now })).toBe(0);
    expect((await AuditArchive.findOne({ businessDate: "2026-01-10" }).lean())!.entries).toBe(2);
  });

  it("looks only at the last week on a quick pass, and at all of it on a full one", async () => {
    await entry("2026-01-10T09:00:00");
    await entry("2026-01-28T09:00:00");
    const now = at("2026-01-30T10:00:00");
    expect(await archivePendingDays(world.restaurantId, { fullScan: false, now })).toBe(1);
    expect(await saved()).toEqual(["2026-01-28"]);
    expect(await archivePendingDays(world.restaurantId, { fullScan: true, now })).toBe(1);
    expect(await saved()).toEqual(["2026-01-10", "2026-01-28"]);
  });

  it("catches a long history up a month at a time", async () => {
    // 40 old days, one entry each, then a day a year later so the history spans more than one window.
    for (let i = 0; i < 40; i += 1) {
      const day = new Date(Date.UTC(2025, 2, 1 + i, 6, 0));
      await entry(`${day.toISOString().slice(0, 10)}T11:00:00`);
    }
    const now = at("2026-06-01T10:00:00");
    expect(await archivePendingDays(world.restaurantId, { fullScan: true, now })).toBe(31);
    expect(await archivePendingDays(world.restaurantId, { fullScan: true, now })).toBe(9);
    expect(await archivePendingDays(world.restaurantId, { fullScan: true, now })).toBe(0);
    expect(await AuditArchive.countDocuments()).toBe(40);
  });

  it("does nothing for a restaurant with no entries, and runs over every restaurant", async () => {
    expect(await archivePendingDays(world.restaurantId, { fullScan: true, now: at("2026-01-13T10:00:00") })).toBe(0);
    await entry("2026-01-10T09:00:00");
    await runAuditArchive({ fullScan: true, now: at("2026-01-13T10:00:00") });
    expect(await saved()).toEqual(["2026-01-10"]);
  });
});
