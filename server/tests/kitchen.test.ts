import { beforeAll, describe, expect, it } from "vitest";

import { on } from "../src/core/events";
import FoodItem from "../src/models/FoodItem";
import { api, bearer, createWorld, loginAdmin, loginChef, seatTable, World } from "./fixtures";

let world: World;
let owner: string;
let chef: string;

beforeAll(async () => {
  world = await createWorld();
  owner = await loginAdmin();
  chef = await loginChef();
});

async function orderWith(foodItemId: string, quantity = 1) {
  const seat = await seatTable(1);
  await api()
    .post(`/api/orders/${seat.orderId}/items`)
    .set(bearer(seat.token))
    .send({ items: [{ foodItemId, quantity }] });
  return seat;
}

describe("KOT printing", () => {
  it("numbers rounds per order and tokens per business day", async () => {
    const seat = await orderWith(world.food.dosa);
    const kotSent: number[] = [];
    const stop = on("order.kotSent", (event) => void kotSent.push(event.round));

    const first = await api().post(`/api/orders/${seat.orderId}/kot/print`).set(bearer(chef));
    expect(first.body).toMatchObject({ round: 1, tokenNumber: 1 });
    expect(first.body.items).toHaveLength(1);

    const nothing = await api().post(`/api/orders/${seat.orderId}/kot/print`).set(bearer(chef));
    expect(nothing.body).toEqual({ round: null, items: [], message: "No new items to send to the kitchen" });

    await api()
      .post(`/api/orders/${seat.orderId}/items`)
      .set(bearer(seat.token))
      .send({ items: [{ foodItemId: world.food.coffee, quantity: 1 }] });
    const second = await api().post(`/api/orders/${seat.orderId}/kot/print`).set(bearer(owner));
    expect(second.body).toMatchObject({ round: 2, tokenNumber: 2 });

    stop();
    expect(kotSent).toEqual([1, 2]);

    await api().patch(`/api/orders/${seat.orderId}/cancel`).set(bearer(owner));
  });

  it("serves the ticket as a PDF and validates the round", async () => {
    const seat = await orderWith(world.food.vada);
    await api().post(`/api/orders/${seat.orderId}/kot/print`).set(bearer(chef));

    const pdf = await api().get(`/api/orders/${seat.orderId}/kot/1/pdf`).set(bearer(chef));
    expect(pdf.status).toBe(200);
    expect(pdf.headers["content-type"]).toBe("application/pdf");

    expect((await api().get(`/api/orders/${seat.orderId}/kot/9/pdf`).set(bearer(chef))).status).toBe(404);
    expect((await api().get(`/api/orders/${seat.orderId}/kot/abc/pdf`).set(bearer(chef))).status).toBe(400);

    await api().patch(`/api/orders/${seat.orderId}/cancel`).set(bearer(owner));
  });
});

describe("item status", () => {
  it("moves an item through preparing, ready and served in order", async () => {
    const seat = await orderWith(world.food.dosa);
    const early = await api()
      .get(`/api/orders/${seat.orderId}`)
      .set(bearer(owner))
      .then((res) => res.body.items[0]._id);
    expect((await api().patch(`/api/orders/items/${early}/preparing`).set(bearer(chef))).status).toBe(404);

    const kot = await api().post(`/api/orders/${seat.orderId}/kot/print`).set(bearer(chef));
    const itemId = kot.body.items[0]._id;

    expect((await api().patch(`/api/orders/items/${itemId}/ready`).set(bearer(chef))).status).toBe(404);
    expect((await api().patch(`/api/orders/items/${itemId}/preparing`).set(bearer(chef))).body.status).toBe(
      "preparing"
    );
    const ready = await api().patch(`/api/orders/items/${itemId}/ready`).set(bearer(chef));
    expect(ready.body.status).toBe("ready");
    expect(ready.body.readyAt).toBeTruthy();
    expect((await api().patch(`/api/orders/items/${itemId}/serve`).set(bearer(chef))).body.status).toBe("served");
    expect((await api().patch(`/api/orders/items/${itemId}/serve`).set(bearer(chef))).status).toBe(404);
    expect((await api().patch(`/api/orders/items/zzz/serve`).set(bearer(chef))).status).toBe(400);

    await api().patch(`/api/orders/${seat.orderId}/pay`).set(bearer(owner)).send({ paymentMethod: "cash" });
  });

  it("lists open work in token order and filters by table", async () => {
    const a = await orderWith(world.food.vada);
    await api().post(`/api/orders/${a.orderId}/kot/print`).set(bearer(chef));

    const queue = await api().get("/api/orders/kot/queue").set(bearer(chef));
    expect(queue.status).toBe(200);
    const tokens = queue.body.map((group: { tokenNumber: number | null }) => group.tokenNumber);
    expect(tokens).toEqual([...tokens].sort((x, y) => (x ?? Infinity) - (y ?? Infinity)));

    const filtered = await api().get("/api/orders/kot/queue").set(bearer(chef)).query({ tableId: world.tableIds[0] });
    expect(
      filtered.body.every((g: { order: { tableId: { _id: string } } }) => g.order.tableId._id === world.tableIds[0])
    ).toBe(true);
    expect((await api().get("/api/orders/kot/queue").set(bearer(chef)).query({ tableId: "x" })).status).toBe(400);
  });
});

describe("the queue's prep time per dish", () => {
  it("gives each queue item its dish's prep time in minutes, 0 when none is set", async () => {
    const seat = await orderWith(world.food.dosa);
    await api()
      .post(`/api/orders/${seat.orderId}/items`)
      .set(bearer(seat.token))
      .send({ items: [{ foodItemId: world.food.vada, quantity: 1 }] });
    await FoodItem.updateOne({ _id: world.food.vada }, { $set: { prepTimeMinutes: 0 } });
    await api().post(`/api/orders/${seat.orderId}/kot/print`).set(bearer(chef));

    const queue = await api().get("/api/orders/kot/queue").set(bearer(chef));
    const group = queue.body.find((g: { order: { _id: string } }) => g.order._id === seat.orderId);
    const prepOf = (name: string) =>
      group.items.find((i: { foodName: string }) => i.foodName === name)?.prepMinutes;
    expect(prepOf("Masala Dosa")).toBe(12);
    expect(prepOf("Medu Vada")).toBe(0);
    // The item keeps its own fields (times, status) next to the prep time.
    expect(group.items[0]).toMatchObject({ status: "pending", kotRound: 1 });
    expect(group.items[0].kotPrintedAt).toBeTruthy();
    await FoodItem.updateOne({ _id: world.food.vada }, { $set: { prepTimeMinutes: 5 } });
  });
});

describe("plates of one line, one by one", () => {
  it("serves and cooks single plates of a 3× line, each on its own", async () => {
    const seat = await orderWith(world.food.dosa, 3);
    await api().post(`/api/orders/${seat.orderId}/kot/print`).set(bearer(chef));
    const lines = async () =>
      ((await api().get(`/api/orders/${seat.orderId}`).set(bearer(owner))).body.items as {
        _id: string;
        quantity: number;
        status: string;
        tokenNumber: number | null;
        total: number;
        unitPrice: number;
      }[]).filter((i) => i.status !== "cancelled");
    const line = (await lines())[0];
    expect(line.quantity).toBe(3);

    const started = await api().patch(`/api/orders/items/${line._id}/preparing`).set(bearer(chef)).send({ quantity: 1 });
    expect(started.status).toBe(200);
    expect(started.body).toMatchObject({ quantity: 1, status: "preparing", tokenNumber: line.tokenNumber });
    expect(started.body._id).not.toBe(line._id);
    let now = await lines();
    expect(now.map((i) => [i.quantity, i.status]).sort()).toEqual([[1, "preparing"], [2, "pending"]].sort());
    expect(now.reduce((s, i) => s + i.total, 0)).toBe(line.unitPrice * 3);

    expect((await api().patch(`/api/orders/items/${started.body._id}/serve`).set(bearer(chef)).send({})).body.status).toBe("served");
    const second = await api().patch(`/api/orders/items/${line._id}/serve`).set(bearer(chef)).send({ quantity: 1 });
    expect(second.body).toMatchObject({ quantity: 1, status: "served" });
    now = await lines();
    expect(now.map((i) => [i.quantity, i.status]).sort()).toEqual([[1, "pending"], [1, "served"], [1, "served"]].sort());

    const rest = await api().patch(`/api/orders/items/${line._id}/serve`).set(bearer(chef)).send({ quantity: 5 });
    expect(rest.body).toMatchObject({ _id: line._id, quantity: 1, status: "served" });
  });
});

describe("priority of one ticket", () => {
  it("changes only the ticket (token) it is set on, not the order's other tickets", async () => {
    const seat = await orderWith(world.food.dosa);
    const first = await api().post(`/api/orders/${seat.orderId}/kot/print`).set(bearer(chef));
    await api().post(`/api/orders/${seat.orderId}/items`).set(bearer(seat.token)).send({ items: [{ foodItemId: world.food.vada, quantity: 1 }] });
    const second = await api().post(`/api/orders/${seat.orderId}/kot/print`).set(bearer(chef));
    const [t1, t2] = [first.body.tokenNumber, second.body.tokenNumber];
    expect(t1).not.toBe(t2);

    const rush = await api().patch(`/api/orders/${seat.orderId}/priority`).set(bearer(chef)).send({ priority: "rush", token: t2 });
    expect(rush.status).toBe(200);
    const group = (await api().get("/api/orders/kot/queue").set(bearer(chef))).body.find(
      (g: { order: { _id: string } }) => g.order._id === seat.orderId
    );
    expect(group.order.ticketPriority).toEqual({ [String(t2)]: "rush" });
    expect(group.order.priority ?? "normal").toBe("normal");

    // The other ticket can have its own, and the order-level call still works as before.
    await api().patch(`/api/orders/${seat.orderId}/priority`).set(bearer(chef)).send({ priority: "high", token: t1 });
    const both = (await api().get("/api/orders/kot/queue").set(bearer(chef))).body.find(
      (g: { order: { _id: string } }) => g.order._id === seat.orderId
    );
    expect(both.order.ticketPriority).toEqual({ [String(t1)]: "high", [String(t2)]: "rush" });
    expect((await api().patch(`/api/orders/${seat.orderId}/priority`).set(bearer(chef)).send({ priority: "bad", token: t1 })).status).toBe(400);
  });
});
