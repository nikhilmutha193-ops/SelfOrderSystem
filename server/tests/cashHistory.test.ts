import { beforeAll, describe, expect, it } from "vitest";

import Admin from "../src/models/Admin";
import Shift from "../src/models/Shift";
import { hashPassword } from "../src/utils/password";
import { api, bearer, createWorld, loginAdmin, World } from "./fixtures";

let world: World;
let owner: string;
let cashier: string;
let manager: string;

const post = (token: string, body: object) => api().post("/api/shifts/current/cash").set(bearer(token)).send(body);
const history = (token: string, query = "") => api().get(`/api/shifts/cash-movements${query}`).set(bearer(token));

beforeAll(async () => {
  world = await createWorld();
  await Admin.create({
    restaurantId: world.restaurantId,
    username: "cashier",
    passwordHash: await hashPassword("Cashier@123"),
    securityQuestion: "Favourite colour?",
    securityAnswerHash: await hashPassword("red"),
    permissions: new Map([["dayClose", "edit"]]),
  });
  owner = await loginAdmin();
  cashier = await loginAdmin("cashier", "Cashier@123");
  manager = await loginAdmin("manager", "Manager@123");
});

describe("cash in / out history", () => {
  it("is empty before any cash moves", async () => {
    const res = await history(owner);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      movements: [],
      totals: { cashIn: 0, cashOut: 0, net: 0, inCount: 0, outCount: 0 },
      people: [],
    });
  });

  it("lists every entry with its time, reason and the person, newest first, with totals", async () => {
    await api().post("/api/shifts/open").set(bearer(owner)).send({ openingFloat: 500 });
    await post(owner, { type: "out", amount: 40, reason: "Bought milk" });
    await post(cashier, { type: "in", amount: 200, reason: "Float top-up" });
    await post(cashier, { type: "out", amount: 15.5, reason: "Ice" });

    const res = await history(owner);
    expect(res.status).toBe(200);
    expect(res.body.movements.map((m: { reason: string }) => m.reason)).toEqual(["Ice", "Float top-up", "Bought milk"]);
    expect(res.body.movements[0]).toMatchObject({ type: "out", amount: 15.5, byName: "cashier" });
    expect(res.body.movements[2]).toMatchObject({ type: "out", amount: 40, byName: "owner" });
    expect(new Date(res.body.movements[0].at).getTime()).toBeGreaterThanOrEqual(new Date(res.body.movements[2].at).getTime());
    expect(res.body.movements[0].shiftId).toBeTruthy();
    expect(res.body.totals).toEqual({ cashIn: 200, cashOut: 55.5, net: 144.5, inCount: 1, outCount: 2 });
    expect(res.body.people).toEqual(["cashier", "owner"]);
  });

  it("filters by type and by person, and the totals follow the filter while the people list does not", async () => {
    const outs = await history(owner, "?type=out");
    expect(outs.body.movements.map((m: { reason: string }) => m.reason)).toEqual(["Ice", "Bought milk"]);
    expect(outs.body.totals).toMatchObject({ cashIn: 0, cashOut: 55.5, outCount: 2 });

    const mine = await history(owner, "?person=cashier");
    expect(mine.body.movements.map((m: { reason: string }) => m.reason)).toEqual(["Ice", "Float top-up"]);
    expect(mine.body.totals).toEqual({ cashIn: 200, cashOut: 15.5, net: 184.5, inCount: 1, outCount: 1 });
    expect(mine.body.people).toEqual(["cashier", "owner"]);

    expect((await history(owner, "?type=sideways")).status).toBe(400);
  });

  it("limits the rows but totals everything that matches", async () => {
    const res = await history(owner, "?limit=1");
    expect(res.body.movements).toHaveLength(1);
    expect(res.body.totals).toMatchObject({ inCount: 1, outCount: 2, cashOut: 55.5 });
  });

  it("filters by business date, across shifts, closed ones included", async () => {
    await api().post("/api/shifts/current/close").set(bearer(owner)).send({ countedCash: 640 });
    await api().post("/api/shifts/open").set(bearer(owner)).send({ openingFloat: 100 });
    await post(owner, { type: "in", amount: 30, reason: "Second shift" });

    // Move the first shift's entries to a day well in the past, a minute apart.
    const old = new Date("2026-01-10T06:30:00.000Z").getTime();
    const first = await Shift.findOne({ restaurantId: world.restaurantId, isOpen: false });
    first!.cashMovements.forEach((m, i) => (m.at = new Date(old + i * 60_000)));
    first!.markModified("cashMovements");
    await first!.save();

    const all = await history(owner);
    expect(all.body.movements.map((m: { reason: string }) => m.reason)).toEqual([
      "Second shift",
      "Ice",
      "Float top-up",
      "Bought milk",
    ]);
    expect(all.body.totals).toMatchObject({ inCount: 2, outCount: 2 });

    const january = await history(owner, "?from=2026-01-10&to=2026-01-10");
    expect(january.body.movements.map((m: { reason: string }) => m.reason).sort()).toEqual(["Bought milk", "Float top-up", "Ice"]);
    expect(january.body.totals).toMatchObject({ cashIn: 200, cashOut: 55.5 });

    const recent = await history(owner, "?from=2026-02-01");
    expect(recent.body.movements.map((m: { reason: string }) => m.reason)).toEqual(["Second shift"]);

    const before = await history(owner, "?to=2026-01-09");
    expect(before.body.movements).toEqual([]);
    expect((await history(owner, "?from=10-01-2026")).status).toBe(400);
  });

  it("is for logins with Cash shifts access", async () => {
    expect((await history(manager)).status).toBe(403);
    expect((await history(cashier)).status).toBe(200);
    expect((await api().get("/api/shifts/cash-movements")).status).toBe(401);
  });
});
