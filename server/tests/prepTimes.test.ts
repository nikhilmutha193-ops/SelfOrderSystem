import { afterEach, beforeAll, describe, expect, it } from "vitest";

import OrderItem from "../src/models/OrderItem";
import Restaurant from "../src/models/Restaurant";
import { api, bearer, counterOrder, createWorld, loginAdmin, loginChef, World } from "./fixtures";

let world: World;
let owner: string;
let chef: string;

beforeAll(async () => {
  world = await createWorld();
  owner = await loginAdmin();
  chef = await loginChef();
});

afterEach(async () => {
  await Restaurant.updateOne(
    { _id: world.restaurantId },
    { $unset: { "kotSettings.steps": "", "kotSettings.prepMeasuredTo": "", "kotSettings.prepMeasuredFrom": "" } }
  );
});

const setSteps = (steps: object) =>
  api().put("/api/restaurant/settings").set(bearer(owner)).send({ kotSettings: { steps } });
const setPrep = (prepMeasuredTo: string) =>
  api().put("/api/restaurant/settings").set(bearer(owner)).send({ kotSettings: { prepMeasuredTo } });
const setFrom = (prepMeasuredFrom: string) =>
  api().put("/api/restaurant/settings").set(bearer(owner)).send({ kotSettings: { prepMeasuredFrom } });
const report = async () =>
  (await api().get("/api/analytics/prep-times").set(bearer(owner))).body as {
    measuredTo: "ready" | "served";
    measuredFrom: "kot" | "cooking";
    cookingStepOff?: boolean;
    rows: { name: string; actualAvg: number; samples: number }[];
  };
const rows = async () => (await report()).rows;
const rowFor = async (name: string) => (await rows()).find((r) => r.name === name);

/** A sent dish whose ticket came out `minutesAgo` minutes ago. */
async function sentDish(foodItemId: string, minutesAgo: number) {
  const orderId = await counterOrder(owner, [{ foodItemId, quantity: 1 }]);
  const [item] = await OrderItem.find({ orderId });
  await OrderItem.updateOne({ _id: item._id }, { $set: { kotPrintedAt: new Date(Date.now() - minutesAgo * 60_000) } });
  return item._id.toString();
}
const patch = (itemId: string, action: "preparing" | "ready" | "serve") =>
  api().patch(`/api/orders/items/${itemId}/${action}`).set(bearer(chef));

describe("preparation time, actual vs estimated", () => {
  it("measures from the KOT print to Ready", async () => {
    const id = await sentDish(world.food.dosa, 12);
    await patch(id, "preparing");
    expect((await patch(id, "ready")).status).toBe(200);
    const row = (await rowFor("Masala Dosa"))!;
    expect(row.samples).toBe(1);
    expect(row.actualAvg).toBeGreaterThan(11.9);
    expect(row.actualAvg).toBeLessThan(12.5);
  });

  it("measures from the KOT print to Served when the Ready step is off", async () => {
    expect((await setSteps({ preparing: false, ready: false, served: true })).status).toBe(200);
    const id = await sentDish(world.food.vada, 6);
    expect(await rowFor("Medu Vada")).toBeUndefined();
    expect((await patch(id, "serve")).status).toBe(200);
    const row = (await rowFor("Medu Vada"))!;
    expect(row.samples).toBe(1);
    expect(row.actualAvg).toBeGreaterThan(5.9);
    expect(row.actualAvg).toBeLessThan(6.5);
  });

  it("measures from the KOT print to Ready when the Served step is off", async () => {
    expect((await setSteps({ preparing: false, ready: true, served: false })).status).toBe(200);
    const id = await sentDish(world.food.coffee, 4);
    expect((await patch(id, "ready")).status).toBe(200);
    const row = (await rowFor("Filter Coffee"))!;
    expect(row.samples).toBe(1);
    expect(row.actualAvg).toBeGreaterThan(3.9);
  });

  it("keeps the Ready time as the end when staff serve the dish later", async () => {
    // Ready, then served by staff: the sample is still print-to-ready, not print-to-served.
    const id = await sentDish(world.food.dosa, 20);
    await patch(id, "preparing");
    await patch(id, "ready");
    const before = (await rowFor("Masala Dosa"))!;
    await new Promise((resolve) => setTimeout(resolve, 20));
    await patch(id, "serve");
    const after = (await rowFor("Masala Dosa"))!;
    expect(after.samples).toBe(before.samples);
    expect(after.actualAvg).toBeCloseTo(before.actualAvg, 1);
  });
  it("measures until Served when the owner chooses it, and refuses any other choice", async () => {
    await OrderItem.deleteMany({});
    expect((await report()).measuredTo).toBe("ready");

    // Printed 10 minutes ago, ready 4 minutes after that, served now.
    const id = await sentDish(world.food.coffee, 10);
    await patch(id, "preparing");
    await patch(id, "ready");
    await OrderItem.updateOne({ _id: id }, { $set: { readyAt: new Date(Date.now() - 6 * 60_000) } });
    await patch(id, "serve");

    const toReady = await report();
    expect(toReady.rows.find((r) => r.name === "Filter Coffee")!.actualAvg).toBeGreaterThan(3.9);
    expect(toReady.rows.find((r) => r.name === "Filter Coffee")!.actualAvg).toBeLessThan(4.5);

    expect((await setPrep("later")).status).toBe(400);
    expect((await setPrep("served")).status).toBe(200);
    const saved = await api().get("/api/restaurant/settings").set(bearer(owner));
    expect(saved.body.kotSettings.prepMeasuredTo).toBe("served");
    const toServed = await report();
    expect(toServed.measuredTo).toBe("served");
    const coffee = toServed.rows.find((r) => r.name === "Filter Coffee")!;
    expect(coffee.samples).toBe(1);
    expect(coffee.actualAvg).toBeGreaterThan(9.9);
    expect(coffee.actualAvg).toBeLessThan(10.5);

    // A dish nobody has served yet has no served time to measure.
    const open = await sentDish(world.food.vada, 5);
    await patch(open, "preparing");
    await patch(open, "ready");
    expect((await report()).rows.find((r) => r.name === "Medu Vada")).toBeUndefined();
  });
  describe("where the clock starts", () => {
    /** Printed 10 minutes ago, cooking started 6 minutes ago, ready now. */
    async function cookedDish(foodItemId: string) {
      const id = await sentDish(foodItemId, 10);
      await patch(id, "preparing");
      await OrderItem.updateOne({ _id: id }, { $set: { preparingAt: new Date(Date.now() - 6 * 60_000) } });
      await patch(id, "ready");
      return id;
    }
    const avgOf = async (name: string) => (await rowFor(name))?.actualAvg;

    it("starts at the KOT by default, and at Start cooking when the owner chooses it", async () => {
      await OrderItem.deleteMany({});
      await cookedDish(world.food.dosa);
      const kot = await report();
      expect(kot.measuredFrom).toBe("kot");
      expect(await avgOf("Masala Dosa")).toBeGreaterThan(9.9);
      expect(await avgOf("Masala Dosa")).toBeLessThan(10.5);

      expect((await setFrom("later")).status).toBe(400);
      expect((await setFrom("cooking")).status).toBe(200);
      const cooking = await report();
      expect(cooking.measuredFrom).toBe("cooking");
      expect(await avgOf("Masala Dosa")).toBeGreaterThan(5.9);
      expect(await avgOf("Masala Dosa")).toBeLessThan(6.5);
    });

    it("leaves out a dish that was never started when measuring from Start cooking", async () => {
      expect((await setFrom("cooking")).status).toBe(200);
      const id = await sentDish(world.food.vada, 5);
      expect((await patch(id, "serve")).status).toBe(200); // served straight from the waiting list
      expect(await rowFor("Medu Vada")).toBeUndefined();
      expect((await setFrom("kot")).status).toBe(200);
      expect(await avgOf("Medu Vada")).toBeGreaterThan(4.9);
    });

    it("uses the KOT time when the Cooking step is off, and says so", async () => {
      await OrderItem.deleteMany({});
      expect((await setFrom("cooking")).status).toBe(200);
      expect((await setSteps({ preparing: false, ready: true, served: true })).status).toBe(200);
      const id = await sentDish(world.food.coffee, 7);
      expect((await patch(id, "ready")).status).toBe(200);
      const result = await report();
      expect(result).toMatchObject({ measuredFrom: "kot", cookingStepOff: true });
      expect(await avgOf("Filter Coffee")).toBeGreaterThan(6.9);
    });

    it("can stop at Served and start at Start cooking together", async () => {
      await OrderItem.deleteMany({});
      expect((await setFrom("cooking")).status).toBe(200);
      expect((await setPrep("served")).status).toBe(200);
      const id = await sentDish(world.food.dosa, 12);
      await patch(id, "preparing");
      await OrderItem.updateOne({ _id: id }, { $set: { preparingAt: new Date(Date.now() - 8 * 60_000) } });
      await patch(id, "ready");
      await patch(id, "serve");
      expect(await avgOf("Masala Dosa")).toBeGreaterThan(7.9);
      expect(await avgOf("Masala Dosa")).toBeLessThan(8.6);
    });
  });
});
