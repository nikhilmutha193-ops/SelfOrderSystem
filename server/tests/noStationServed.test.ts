import { beforeAll, describe, expect, it } from "vitest";

import { on } from "../src/core/events";
import FoodItem from "../src/models/FoodItem";
import OrderItem from "../src/models/OrderItem";
import PrintJob from "../src/models/PrintJob";
import Restaurant from "../src/models/Restaurant";
import { api, bearer, createWorld, loginAdmin, World } from "./fixtures";

// The fixture's dishes share one category with no station. Once the restaurant has a station and a dish is on it,
// the dishes that are on no station (vada, coffee) skip the kitchen: no KOT, marked served as they are sent.
let world: World;
let owner: string;
let grill = "";
const stock: Record<string, string> = {};

beforeAll(async () => {
  world = await createWorld();
  owner = await loginAdmin();
});

const takeaway = async (lines: { foodItemId: string; quantity: number }[], name = "Walk-in") => {
  const order = await api().post("/api/orders/takeaway").set(bearer(owner)).send({ customerName: name });
  expect(order.status).toBe(201);
  const orderId: string = order.body._id;
  await api().post(`/api/orders/${orderId}/items`).set(bearer(owner)).send({ items: lines });
  return orderId;
};
const sendKot = (orderId: string) => api().post(`/api/orders/${orderId}/kot/print`).set(bearer(owner));
const itemOf = (orderId: string, foodItemId: string) => OrderItem.findOne({ orderId, foodItemId });
const setKot = (kotSettings: Record<string, unknown>) =>
  api().put("/api/restaurant/settings").set(bearer(owner)).send({ kotSettings });

describe("dishes with no station", () => {
  it("get a normal KOT while the restaurant has no stations at all", async () => {
    const orderId = await takeaway([{ foodItemId: world.food.vada, quantity: 1 }]);
    const res = await sendKot(orderId);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ round: 1 });
    const vada = await itemOf(orderId, world.food.vada);
    expect(vada).toMatchObject({ kotRound: 1, status: "pending" });
    expect(vada!.servedDirect).toBeFalsy();
  });

  it("make no KOT and are marked served once the restaurant has stations", async () => {
    const station = await api().post("/api/printing/stations").set(bearer(owner)).send({ name: "Grill" });
    expect(station.status).toBe(201);
    grill = station.body._id;
    await FoodItem.updateOne({ _id: world.food.dosa }, { stationId: grill });

    const events: string[][] = [];
    const stop = on("order.itemsServedDirect", (event) => void events.push(event.itemIds));
    try {
      const orderId = await takeaway([
        { foodItemId: world.food.dosa, quantity: 2 },
        { foodItemId: world.food.vada, quantity: 3 },
        { foodItemId: world.food.coffee, quantity: 1 },
      ]);
      const res = await sendKot(orderId);
      expect(res.status).toBe(200);
      // One ticket, for the dosa only; the 3 vadas and the coffee were served without one.
      expect(res.body).toMatchObject({ round: expect.any(Number), servedDirect: 4 });
      expect(res.body.items).toHaveLength(1);

      const dosa = await itemOf(orderId, world.food.dosa);
      expect(dosa).toMatchObject({ kotRound: res.body.round, status: "pending" });
      for (const id of [world.food.vada, world.food.coffee]) {
        const direct = await itemOf(orderId, id);
        expect(direct).toMatchObject({ status: "served", servedDirect: true, kotRound: null });
        expect(direct!.servedAt).toBeTruthy();
      }
      expect(events).toHaveLength(1);
      expect(events[0]).toHaveLength(2);

      // The kitchen screen only has the dish that has a ticket.
      const queue = await api().get("/api/orders/kot/queue").set(bearer(owner));
      const names = queue.body
        .filter((g: { order: { _id: string } }) => g.order._id === orderId)
        .flatMap((g: { items: { foodName: string }[] }) => g.items.map((i) => i.foodName));
      expect(names).toContain("Masala Dosa");
      expect(names).not.toContain("Medu Vada");
      expect(names).not.toContain("Filter Coffee");
    } finally {
      stop();
    }
  });

  it("use no KOT number when an order only has such dishes, and the answer says so", async () => {
    const first = await takeaway([{ foodItemId: world.food.dosa, quantity: 1 }]);
    const firstToken = (await sendKot(first)).body.tokenNumber as number;

    const orderId = await takeaway([{ foodItemId: world.food.vada, quantity: 2 }]);
    const res = await sendKot(orderId);
    expect(res.status).toBe(200);
    expect(res.body.round).toBeNull();
    expect(res.body.servedDirect).toBe(2);
    expect(res.body.message).toBe("No kitchen ticket needed: 2 dishes have no station, so they were marked served");
    expect(await PrintJob.countDocuments({ orderId })).toBe(0);
    expect((await itemOf(orderId, world.food.vada))!.kotRound).toBeNull();

    // The next ticket carries the next number: the dishes above took none.
    const next = await takeaway([{ foodItemId: world.food.dosa, quantity: 1 }]);
    expect((await sendKot(next)).body.tokenNumber).toBe(firstToken + 1);

    // Sending again changes nothing and says there is nothing to send.
    const again = await sendKot(orderId);
    expect(again.body).toEqual({ round: null, items: [], message: "No new items to send to the kitchen" });
  });

  it("do not stop the bill, and are not counted as waiting to be sent", async () => {
    const orderId = await takeaway([{ foodItemId: world.food.vada, quantity: 1 }], "Meera");
    await sendKot(orderId);

    const list = (await api().get("/api/pos/today").set(bearer(owner))).body;
    const row = list.orders.find((o: { _id: string }) => o._id === orderId);
    expect(row).toMatchObject({ lastKotRound: null, items: { total: 1, unsent: 0, served: 1 } });
    expect(row.lines[0]).toMatchObject({ name: "Medu Vada", status: "served", sent: true });

    const billed = await api().post(`/api/orders/${orderId}/bill`).set(bearer(owner)).send({});
    expect(billed.status).toBe(200);
    const paid = await api().patch(`/api/orders/${orderId}/pay`).set(bearer(owner)).send({ paymentMethod: "cash" });
    expect(paid.status).toBe(200);
  });

  it("still use their stock, as any dish sent to the kitchen does", async () => {
    const oil = await api().post("/api/inventory/items").set(bearer(owner)).send({ name: "Oil", unit: "ml", purchaseUnit: "L", purchaseFactor: 1000 });
    expect(oil.status).toBe(201);
    stock.Oil = oil.body._id;
    await api().post("/api/inventory/purchases").set(bearer(owner)).send({ lines: [{ stockItemId: stock.Oil, quantity: 1, unitPrice: 150 }] });
    expect((await api().put(`/api/inventory/recipes/${world.food.vada}`).set(bearer(owner)).send({ lines: [{ stockItemId: stock.Oil, quantity: 10 }] })).status).toBe(200);
    const onHand = async () =>
      (await api().get("/api/inventory/items").set(bearer(owner))).body.find((i: { name: string }) => i.name === "Oil").onHand as number;
    const before = await onHand();

    const orderId = await takeaway([{ foodItemId: world.food.vada, quantity: 3 }]);
    await sendKot(orderId);
    expect(await onHand()).toBe(before - 30);

    // Cancelling it afterwards needs a reason like any dish the kitchen had, and writes the food off.
    const item = await itemOf(orderId, world.food.vada);
    const noReason = await api().patch(`/api/orders/items/${item!._id}/cancel`).set(bearer(owner)).send({});
    expect(noReason.status).toBe(400);
    const cancelled = await api().patch(`/api/orders/items/${item!._id}/cancel`).set(bearer(owner)).send({ reason: "wrong_item" });
    expect(cancelled.status).toBe(200);
  });
});

describe("the switch", () => {
  it("keeps the old behaviour when it is turned off", async () => {
    expect((await setKot({ noStationServed: false })).status).toBe(200);
    const orderId = await takeaway([{ foodItemId: world.food.coffee, quantity: 1 }]);
    const res = await sendKot(orderId);
    expect(res.body.round).toEqual(expect.any(Number));
    expect(await itemOf(orderId, world.food.coffee)).toMatchObject({ status: "pending", kotRound: res.body.round });
  });

  it("can be turned on even without stations having been set up", async () => {
    expect((await setKot({ noStationServed: true })).status).toBe(200);
    const orderId = await takeaway([{ foodItemId: world.food.coffee, quantity: 1 }]);
    const res = await sendKot(orderId);
    expect(res.body).toMatchObject({ round: null, servedDirect: 1 });
    expect(await itemOf(orderId, world.food.coffee)).toMatchObject({ status: "served", servedDirect: true });
  });

  it("must be on or off", async () => {
    const res = await setKot({ noStationServed: "yes" });
    expect(res.status).toBe(400);
    expect(res.body.message).toBe("Dishes with no station must be on or off");
  });

  it("follows the setup while it was never chosen: off when a printer takes the unrouted dishes", async () => {
    // Forget the owner's choice, as for a restaurant that never touched it.
    await Restaurant.updateOne({ _id: world.restaurantId }, { $unset: { "kotSettings.noStationServed": "" } });
    const agent = await api().post("/api/printing/agents").set(bearer(owner)).send({ name: "Counter PC" });
    expect(agent.status).toBe(201);
    const printer = await api()
      .post("/api/printing/printers")
      .set(bearer(owner))
      .send({
        name: "Catch-all",
        agentId: agent.body.agentId,
        connection: { type: "network", host: "127.0.0.1", port: 9100 },
        printsUnroutedKots: true,
      });
    expect(printer.status).toBe(201);

    const orderId = await takeaway([{ foodItemId: world.food.vada, quantity: 1 }]);
    const res = await sendKot(orderId);
    expect(res.body.round).toEqual(expect.any(Number));
    expect(await itemOf(orderId, world.food.vada)).toMatchObject({ status: "pending", kotRound: res.body.round });

    // Without that printer the setup says to skip the kitchen again.
    await api().delete(`/api/printing/printers/${printer.body._id}`).set(bearer(owner));
    const skipped = await takeaway([{ foodItemId: world.food.vada, quantity: 1 }]);
    expect((await sendKot(skipped)).body).toMatchObject({ round: null, servedDirect: 1 });
  });
});
