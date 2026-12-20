import { Types } from "mongoose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import Admin from "../src/models/Admin";
import AuditArchive from "../src/models/AuditArchive";
import AuditLog from "../src/models/AuditLog";
import Restaurant from "../src/models/Restaurant";
import { deleteObject } from "../src/utils/objectStore";
import { hashPassword } from "../src/utils/password";
import { api, bearer, createWorld, loginAdmin, World } from "./fixtures";

let world: World;
let owner: string;
let viewer: string;
let manager: string;

const IST = "+05:30";
const when = (local: string) => new Date(`${local}${IST}`);
const ids: Record<string, Types.ObjectId> = {};

/** Writes an entry with its own time, bypassing the timestamps. */
async function entry(key: string, local: string, action: string, actorName: string, summary: string) {
  const createdAt = when(local);
  ids[key] = new Types.ObjectId();
  await AuditLog.collection.insertOne({
    _id: ids[key],
    restaurantId: new Types.ObjectId(world.restaurantId),
    actorName,
    action,
    summary,
    createdAt,
    updatedAt: createdAt,
  });
}

const list = (token: string, query = "") => api().get(`/api/audit${query}`).set(bearer(token));
const RANGE = "?from=2026-01-10&to=2026-01-12";
const backUp = (from: string, to: string, token = owner) =>
  api().post("/api/audit/backup").set(bearer(token)).send({ from, to });
const dayFile = (date: string, saved = false, token = owner) =>
  api().get(`/api/audit/days/${date}/download${saved ? "?saved=1" : ""}`).set(bearer(token));

beforeAll(async () => {
  world = await createWorld();
  // Business days end at 4 am, so 2 am on the 11th still belongs to the 10th.
  await Restaurant.updateOne({ _id: world.restaurantId }, { $set: { dayEndTime: "04:00", timezone: "Asia/Kolkata" } });
  await Admin.create({
    restaurantId: world.restaurantId,
    username: "auditviewer",
    passwordHash: await hashPassword("Viewer@123"),
    securityQuestion: "Favourite colour?",
    securityAnswerHash: await hashPassword("red"),
    permissions: new Map([["audit", "view"]]),
  });
  owner = await loginAdmin();
  viewer = await loginAdmin("auditviewer", "Viewer@123");
  manager = await loginAdmin("manager", "Manager@123");

  await entry("e1", "2026-01-10T09:00:00", "order.pay", "owner", "Paid order A");
  await entry("e2", "2026-01-10T23:30:00", "order.cancel", "chef", "Cancelled order B");
  await entry("e3", "2026-01-11T02:00:00", "order.cancel", "owner", "Cancelled order C after midnight");
  await entry("e4", "2026-01-11T05:00:00", "order.pay", "owner", "Paid order D");
  await entry("e5", "2026-01-12T10:00:00", "order.pay", "chef", "Paid order E");
});

afterAll(async () => {
  // The day files were written to the test backups folder.
  for (const archive of await AuditArchive.find({}).lean()) await deleteObject("backups", archive.storedAs);
});

describe("the audit log by day", () => {
  it("lists a period newest first, each entry with its business date, and the days with their counts", async () => {
    const res = await list(owner, RANGE);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ from: "2026-01-10", to: "2026-01-12", total: 5 });
    expect(res.body.entries.map((e: { summary: string }) => e.summary)).toEqual([
      "Paid order E",
      "Paid order D",
      "Cancelled order C after midnight",
      "Cancelled order B",
      "Paid order A",
    ]);
    // 2 am on the 11th is still the 10th's business day.
    expect(res.body.entries.map((e: { date: string }) => e.date)).toEqual([
      "2026-01-12",
      "2026-01-11",
      "2026-01-10",
      "2026-01-10",
      "2026-01-10",
    ]);
    expect(res.body.days).toEqual([
      { date: "2026-01-12", count: 1, status: "not-saved", saved: null },
      { date: "2026-01-11", count: 1, status: "not-saved", saved: null },
      { date: "2026-01-10", count: 3, status: "not-saved", saved: null },
    ]);
    expect(res.body.actors).toEqual(["chef", "owner"]);
    expect(res.body.actions).toEqual(["order.cancel", "order.pay"]);
    expect(res.body.storage).toEqual({ available: true });
  });

  it("filters by person and action, limits the rows but counts them all, and leaves the day counts whole", async () => {
    const mine = await list(owner, `${RANGE}&actor=owner`);
    expect(mine.body.total).toBe(3);
    expect(mine.body.days.find((d: { date: string }) => d.date === "2026-01-10").count).toBe(3);

    const cancelled = await list(owner, `${RANGE}&action=order.cancel`);
    expect(cancelled.body.entries.map((e: { summary: string }) => e.summary)).toEqual([
      "Cancelled order C after midnight",
      "Cancelled order B",
    ]);

    const two = await list(owner, `${RANGE}&limit=2`);
    expect(two.body.entries).toHaveLength(2);
    expect(two.body.total).toBe(5);
  });

  it("shows the last 30 days when no dates are given, and refuses a bad period", async () => {
    const res = await list(owner);
    expect(res.status).toBe(200);
    expect(res.body.entries.every((e: { summary: string }) => !e.summary.startsWith("Paid order"))).toBe(true);
    expect(res.body.to >= res.body.from).toBe(true);

    expect((await list(owner, "?from=2026-01-10")).status).toBe(400);
    expect((await list(owner, "?from=2026-01-12&to=2026-01-10")).status).toBe(400);
    expect((await list(owner, "?from=2025-01-01&to=2026-06-01")).status).toBe(400);
    expect((await list(owner, "?from=2026-02-30&to=2026-03-02")).status).toBe(400);
    expect((await list(owner, "?from=10-01-2026&to=12-01-2026")).status).toBe(400);
  });

  it("needs the Audit Log module, and edit access to save or restore", async () => {
    expect((await list(manager, RANGE)).status).toBe(403);
    expect((await api().get("/api/audit")).status).toBe(401);
    expect((await list(viewer, RANGE)).status).toBe(200);
    expect((await backUp("2026-01-10", "2026-01-10", viewer)).status).toBe(403);
    expect((await api().post("/api/audit/restore").set(bearer(viewer)).send({ entries: [] })).status).toBe(403);
    expect((await dayFile("2026-01-10", false, viewer)).status).toBe(200);
  });
});

describe("the audit log's own day-by-day backup", () => {
  it("saves each day with entries to its own file, and says which days are up to date", async () => {
    const res = await backUp("2026-01-10", "2026-01-13");
    expect(res.status).toBe(200);
    expect(res.body.saved).toBe(3);
    expect(res.body.days).toEqual([
      { date: "2026-01-10", status: "saved", entries: 3 },
      { date: "2026-01-11", status: "saved", entries: 1 },
      { date: "2026-01-12", status: "saved", entries: 1 },
    ]);
    const records = await AuditArchive.find({ restaurantId: world.restaurantId }).sort({ businessDate: 1 }).lean();
    expect(records.map((r) => [r.businessDate, r.entries, r.trigger])).toEqual([
      ["2026-01-10", 3, "manual"],
      ["2026-01-11", 1, "manual"],
      ["2026-01-12", 1, "manual"],
    ]);
    expect(records[0].storedAs).toBe(`${world.restaurantId}/audit/audit-2026-01-10.json`);

    const after = await list(owner, RANGE);
    expect(after.body.days.map((d: { date: string; status: string }) => [d.date, d.status])).toEqual([
      ["2026-01-12", "saved"],
      ["2026-01-11", "saved"],
      ["2026-01-10", "saved"],
    ]);
    expect(after.body.days[2].saved).toMatchObject({ entries: 3, trigger: "manual" });
    expect(after.body.days[2].saved.sizeBytes).toBeGreaterThan(100);
  });

  it("holds the day's entries, oldest first, in the saved file", async () => {
    const res = await dayFile("2026-01-10", true);
    expect(res.status).toBe(200);
    expect(res.headers["content-disposition"]).toContain("audit-resto_test-2026-01-10.json");
    const file = JSON.parse(res.text);
    expect(file.meta).toMatchObject({ type: "audit-log-day", businessDate: "2026-01-10", entries: 3 });
    expect(file.entries.map((e: { summary: string }) => e.summary)).toEqual([
      "Paid order A",
      "Cancelled order B",
      "Cancelled order C after midnight",
    ]);
    expect(file.entries[0]).toMatchObject({ _id: String(ids.e1), actorName: "owner", action: "order.pay" });
    expect(file.entries[0].createdAt).toBe(when("2026-01-10T09:00:00").toISOString());
  });

  it("shows a day as changed once entries are added after it was saved, and saves it again", async () => {
    await entry("e6", "2026-01-10T12:00:00", "order.pay", "owner", "Paid order F, later");
    const changed = await list(owner, RANGE);
    expect(changed.body.days.find((d: { date: string }) => d.date === "2026-01-10")).toMatchObject({
      count: 4,
      status: "changed",
    });
    const again = await backUp("2026-01-10", "2026-01-10");
    expect(again.body.days).toEqual([{ date: "2026-01-10", status: "saved", entries: 4 }]);
    expect(JSON.parse((await dayFile("2026-01-10", true)).text).meta.entries).toBe(4);
    expect((await list(owner, RANGE)).body.days.find((d: { date: string }) => d.date === "2026-01-10").status).toBe("saved");
  });

  it("never replaces a saved day with one that has fewer entries, and can put the missing entries back", async () => {
    await AuditLog.collection.deleteOne({ _id: ids.e1 });
    const missing = await list(owner, RANGE);
    expect(missing.body.days.find((d: { date: string }) => d.date === "2026-01-10")).toMatchObject({
      count: 3,
      status: "missing",
    });

    const kept = await backUp("2026-01-10", "2026-01-10");
    expect(kept.body.days).toEqual([{ date: "2026-01-10", status: "kept", entries: 4 }]);
    expect(kept.body.kept).toBe(1);
    expect(JSON.parse((await dayFile("2026-01-10", true)).text).meta.entries).toBe(4);

    const restored = await api().post("/api/audit/days/2026-01-10/restore").set(bearer(owner));
    expect(restored.status).toBe(200);
    expect(restored.body).toEqual({ added: 1, alreadyThere: 3, skipped: 0 });
    // Back as it was: same id, same time.
    const back = await AuditLog.findById(ids.e1).lean();
    expect(back).toMatchObject({ actorName: "owner", action: "order.pay", summary: "Paid order A" });
    expect(back!.createdAt.toISOString()).toBe(when("2026-01-10T09:00:00").toISOString());
    expect((await list(owner, RANGE)).body.days.find((d: { date: string }) => d.date === "2026-01-10").status).toBe("saved");
  });

  it("downloads a day as it is now, and says so when there is nothing", async () => {
    const live = await dayFile("2026-01-11");
    expect(live.status).toBe(200);
    expect(JSON.parse(live.text).entries.map((e: { summary: string }) => e.summary)).toEqual(["Paid order D"]);
    expect((await dayFile("2026-01-20")).status).toBe(404);
    expect((await dayFile("2026-01-20", true)).status).toBe(404);
    expect((await dayFile("2026-13-01")).status).toBe(400);
    expect((await dayFile("tomorrow")).status).toBe(400);
  });

  it("refuses a bad period to save", async () => {
    expect((await backUp("2026-01-12", "2026-01-10")).status).toBe(400);
    expect((await backUp("2025-01-01", "2026-06-01")).status).toBe(400);
    expect((await api().post("/api/audit/backup").set(bearer(owner)).send({ from: "2026-01-10" })).status).toBe(400);
  });
});

describe("restoring from a file", () => {
  it("adds only the entries that are missing, as they were, and never changes one that is there", async () => {
    const file = JSON.parse((await dayFile("2026-01-10", true)).text);
    await AuditLog.collection.deleteMany({ _id: { $in: [ids.e2, ids.e3] } });
    // An entry the file has, edited in the file: the one in the database must stay as it is.
    file.entries.find((e: { _id: string }) => e._id === String(ids.e1)).summary = "Edited in the file";
    // The file's own restaurantId (if any) is ignored.
    file.entries[1].restaurantId = String(new Types.ObjectId());

    const res = await api().post("/api/audit/restore").set(bearer(owner)).send(file);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ added: 2, alreadyThere: 2, skipped: 0 });
    expect((await AuditLog.findById(ids.e1).lean())!.summary).toBe("Paid order A");
    const e2 = await AuditLog.findById(ids.e2).lean();
    expect(String(e2!.restaurantId)).toBe(world.restaurantId);
    expect(e2!.createdAt.toISOString()).toBe(when("2026-01-10T23:30:00").toISOString());
    expect(await AuditLog.countDocuments({ _id: ids.e2 })).toBe(1);

    // Again: nothing to add, nothing doubled.
    const second = await api().post("/api/audit/restore").set(bearer(owner)).send(file);
    expect(second.body).toEqual({ added: 0, alreadyThere: 4, skipped: 0 });
  });

  it("accepts a plain list, skips entries it cannot read, and refuses what is not an audit file", async () => {
    const lone = new Types.ObjectId();
    const res = await api()
      .post("/api/audit/restore")
      .set(bearer(owner))
      .send([
        { _id: String(lone), actorName: "owner", action: "order.pay", summary: "From a plain list", createdAt: "2026-01-09T10:00:00.000Z" },
        { _id: "not-an-id", actorName: "owner", action: "x", summary: "bad id", createdAt: "2026-01-09T10:00:00.000Z" },
        { _id: String(new Types.ObjectId()), actorName: "owner", action: "x", summary: "bad date", createdAt: "yesterday" },
        "nonsense",
      ]);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ added: 1, alreadyThere: 0, skipped: 3 });
    expect(await AuditLog.countDocuments({ _id: lone })).toBe(1);

    expect((await api().post("/api/audit/restore").set(bearer(owner)).send({ hello: "world" })).status).toBe(400);
    expect((await api().post("/api/audit/restore").set(bearer(owner)).send({ entries: [{ nope: 1 }] })).status).toBe(400);
  });

  it("records who saved and restored in the audit log itself", async () => {
    const actions = await AuditLog.find({ restaurantId: world.restaurantId, action: /^audit\./ }).lean();
    expect(actions.map((a) => a.action)).toEqual(expect.arrayContaining(["audit.backup", "audit.restore"]));
    expect(actions.every((a) => a.actorName === "owner")).toBe(true);
  });
});

describe("the audit log is never cleared", () => {
  it("has no expiry on its entries or its saved days", async () => {
    for (const model of [AuditLog, AuditArchive]) {
      const indexes = await model.collection.indexes();
      expect(indexes.filter((i) => "expireAfterSeconds" in i)).toEqual([]);
    }
  });

  it("is not in Backup & Restore's data, so Reset data and a restore cannot touch it", async () => {
    const collections = await api().get("/api/backup/collections").set(bearer(owner));
    expect(collections.status).toBe(200);
    const keys = collections.body.map((c: { key: string }) => c.key);
    expect(keys.some((k: string) => /audit/i.test(k))).toBe(false);

    const before = await AuditLog.countDocuments({ restaurantId: world.restaurantId });
    const archives = await AuditArchive.countDocuments({ restaurantId: world.restaurantId });
    expect(before).toBeGreaterThan(5);

    // A backup, then everything reset, then the backup put back: the audit log is only ever added to.
    const exported = await api().get("/api/backup/export").set(bearer(owner));
    expect(exported.status).toBe(200);
    expect(Object.keys(JSON.parse(exported.text)).some((k) => /audit/i.test(k))).toBe(false);
    const reset = await api().post("/api/backup/reset").set(bearer(owner)).send({ collections: keys, password: "Owner@123" });
    expect(reset.status).toBe(200);
    const restore = await api().post("/api/backup/import").set(bearer(owner)).send(JSON.parse(exported.text));
    expect(restore.status).toBe(200);

    expect(await AuditLog.countDocuments({ restaurantId: world.restaurantId })).toBeGreaterThanOrEqual(before);
    expect(await AuditArchive.countDocuments({ restaurantId: world.restaurantId })).toBe(archives);
    for (const key of ["e1", "e2", "e3", "e4", "e5", "e6"]) expect(await AuditLog.countDocuments({ _id: ids[key] })).toBe(1);
    // And the reset itself was written down.
    expect(await AuditLog.countDocuments({ restaurantId: world.restaurantId, action: "data.reset" })).toBe(1);
  });

  it("has no route that deletes an entry or a saved day", async () => {
    for (const [method, path] of [
      ["delete", "/api/audit"],
      ["delete", "/api/audit/days/2026-01-10"],
      ["delete", "/api/audit/backup"],
      ["put", "/api/audit"],
    ] as const) {
      const res = await api()[method](path).set(bearer(owner));
      expect(res.status, `${method} ${path}`).toBe(404);
    }
  });
});
