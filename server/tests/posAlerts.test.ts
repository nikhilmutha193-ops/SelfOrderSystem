import { beforeAll, describe, expect, it } from "vitest";

import { api, bearer, counterOrder, createWorld, loginAdmin, loginChef, seatTable, World } from "./fixtures";

let world: World;
let owner: string;

beforeAll(async () => {
  world = await createWorld();
  owner = await loginAdmin();
});

interface Alert {
  key: string;
  kind: "ready" | "cancelled" | "request";
  title: string;
  detail: string;
  count: number;
  open: boolean;
  tableCode: string | null;
}

const alerts = async (): Promise<Alert[]> => (await api().get("/api/pos/alerts").set(bearer(owner))).body.alerts;

async function posOrder(tableIndex: number, items: { foodItemId: string; quantity: number }[]) {
  const res = await api()
    .post("/api/pos/orders")
    .set(bearer(owner))
    .send({ orderType: "dine-in", tableId: world.tableIds[tableIndex], members: 2, items });
  expect(res.status).toBe(201);
  return res.body.order._id as string;
}

async function itemsOf(orderId: string) {
  const queue = await api().get("/api/orders/kot/queue").set(bearer(owner));
  return queue.body.find((g: { order: { _id: string } }) => g.order._id === orderId).items as {
    _id: string;
    foodName: string;
  }[];
}

describe("POS alerts", () => {
  it("is for signed-in staff with orders access only", async () => {
    expect((await api().get("/api/pos/alerts")).status).toBe(401);
    expect((await api().get("/api/pos/alerts").set(bearer(await loginChef()))).status).toBe(403);
    expect(await alerts()).toEqual([]);
  });

  let orderId: string;

  it("tells when dishes are ready for the table, until they are served", async () => {
    orderId = await posOrder(0, [
      { foodItemId: world.food.coffee, quantity: 2 },
      { foodItemId: world.food.dosa, quantity: 1 },
      { foodItemId: world.food.vada, quantity: 1 },
    ]);
    // Sent to the kitchen but nothing cooked yet: nothing to serve.
    expect(await alerts()).toEqual([]);

    const items = await itemsOf(orderId);
    const coffee = items.find((i) => i.foodName === "Filter Coffee")!;
    await api().patch(`/api/orders/items/${coffee._id}/preparing`).set(bearer(owner));
    await api().patch(`/api/orders/items/${coffee._id}/ready`).set(bearer(owner));

    const [ready] = await alerts();
    expect(ready).toMatchObject({ kind: "ready", count: 2, open: true });
    expect(ready.title).toMatch(/^Table /);
    expect(ready.detail).toBe("2× Filter Coffee");

    // The key changes when another dish of the same order becomes ready, so the bell rings again.
    const dosa = items.find((i) => i.foodName === "Masala Dosa")!;
    await api().patch(`/api/orders/items/${dosa._id}/preparing`).set(bearer(owner));
    await new Promise((resolve) => setTimeout(resolve, 5));
    await api().patch(`/api/orders/items/${dosa._id}/ready`).set(bearer(owner));
    const [both] = await alerts();
    expect(both.key).not.toBe(ready.key);
    expect(both).toMatchObject({ count: 3 });
    expect(both.detail).toContain("Masala Dosa");

    await api().patch(`/api/orders/items/${coffee._id}/serve`).set(bearer(owner));
    await api().patch(`/api/orders/items/${dosa._id}/serve`).set(bearer(owner));
    expect(await alerts()).toEqual([]);
  });

  it("tells when a dish the kitchen already had is cancelled, with the reason", async () => {
    const vada = (await itemsOf(orderId)).find((i) => i.foodName === "Medu Vada")!;
    const res = await api()
      .patch(`/api/orders/items/${vada._id}/cancel`)
      .set(bearer(owner))
      .send({ reason: "wrong_item" });
    expect(res.status).toBe(200);
    const [cancelled] = await alerts();
    expect(cancelled).toMatchObject({ kind: "cancelled", count: 1, open: true });
    expect(cancelled.detail).toBe("Medu Vada · Wrong item");
  });

  it("tells when a table asks for something, until staff read it", async () => {
    const { token, orderId: guestOrder } = await seatTable(2, "Chatty");
    await api().post(`/api/orders/${guestOrder}/chat`).set(bearer(token)).send({ message: "Water please" });
    const request = (await alerts()).find((a) => a.kind === "request")!;
    expect(request).toMatchObject({ detail: "Water please", count: 1, open: true });
    expect(request.title).toMatch(/^Table /);

    await api().get(`/api/orders/${guestOrder}/chat`).set(bearer(owner));
    expect((await alerts()).some((a) => a.kind === "request")).toBe(false);
  });

  it("tells when a whole order is cancelled, and drops its other alerts", async () => {
    const res = await api()
      .patch(`/api/orders/${orderId}/cancel`)
      .set(bearer(owner))
      .send({ reason: "Guest left" });
    expect(res.status).toBe(200);
    const list = await alerts();
    const cancelled = list.filter((a) => a.kind === "cancelled");
    expect(cancelled).toHaveLength(1);
    expect(cancelled[0]).toMatchObject({ detail: "Whole order · Guest left", open: false });
  });

  it("drops a table's request once its order is cancelled", async () => {
    const { token, orderId: guestOrder } = await seatTable(3, "Leaver");
    await api().post(`/api/orders/${guestOrder}/chat`).set(bearer(token)).send({ message: "Check please" });
    expect((await alerts()).some((a) => a.kind === "request")).toBe(true);
    await api().patch(`/api/orders/${guestOrder}/cancel`).set(bearer(owner)).send({});
    expect((await alerts()).some((a) => a.kind === "request")).toBe(false);
  });

  it("stays quiet about an order that never reached the kitchen", async () => {
    const before = (await alerts()).length;
    const id = await counterOrder(owner, [{ foodItemId: world.food.dosa, quantity: 1 }], "Walk-in", {
      sendToKitchen: false,
    });
    await api().patch(`/api/orders/${id}/cancel`).set(bearer(owner)).send({});
    expect((await alerts()).length).toBe(before);
  });

  it("names a takeaway by who it is for", async () => {
    const id = await counterOrder(owner, [{ foodItemId: world.food.dosa, quantity: 1 }], "Ravi");
    const dosa = (await itemsOf(id))[0];
    await api().patch(`/api/orders/items/${dosa._id}/preparing`).set(bearer(owner));
    await api().patch(`/api/orders/items/${dosa._id}/ready`).set(bearer(owner));
    const ready = (await alerts()).find((a) => a.kind === "ready")!;
    expect(ready).toMatchObject({ title: "Takeaway · Ravi", tableCode: null, detail: "Masala Dosa" });
  });
  describe("when the kitchen's last step is Served", () => {
    const setSteps = (steps: object) =>
      api().put("/api/restaurant/settings").set(bearer(owner)).send({ kotSettings: { steps } });
    const forOrder = async (title: string) => (await alerts()).filter((a) => a.title === title && a.kind === "ready");

    it("tells when a dish is served with no Ready step, and opens like a ready one", async () => {
      expect((await setSteps({ preparing: false, ready: false, served: true })).status).toBe(200);
      const id = await counterOrder(owner, [{ foodItemId: world.food.dosa, quantity: 2 }], "Meena");
      expect(await forOrder("Takeaway · Meena")).toEqual([]);

      const dosa = (await itemsOf(id))[0];
      expect((await api().patch(`/api/orders/items/${dosa._id}/serve`).set(bearer(owner))).status).toBe(200);
      const [served] = (await forOrder("Takeaway · Meena")) as (Alert & { served?: boolean })[];
      expect(served).toMatchObject({ kind: "ready", count: 2, detail: "2× Masala Dosa", open: true, served: true });
      expect(served.key.startsWith("served:")).toBe(true);
    });

    it("also tells when Ready is the last step (no Served step), since marking ready serves the dish", async () => {
      expect((await setSteps({ preparing: false, ready: true, served: false })).status).toBe(200);
      const id = await counterOrder(owner, [{ foodItemId: world.food.vada, quantity: 1 }], "Latha");
      const vada = (await itemsOf(id))[0];
      expect((await api().patch(`/api/orders/items/${vada._id}/ready`).set(bearer(owner))).status).toBe(200);
      const [served] = await forOrder("Takeaway · Latha");
      expect(served).toMatchObject({ count: 1, detail: "Medu Vada" });
    });

    it("stays quiet about serving when the Ready step exists, since staff serve those themselves", async () => {
      expect((await setSteps({ preparing: true, ready: true, served: true })).status).toBe(200);
      const id = await counterOrder(owner, [{ foodItemId: world.food.dosa, quantity: 1 }], "Kiran");
      const dosa = (await itemsOf(id))[0];
      await api().patch(`/api/orders/items/${dosa._id}/preparing`).set(bearer(owner));
      await api().patch(`/api/orders/items/${dosa._id}/ready`).set(bearer(owner));
      expect((await forOrder("Takeaway · Kiran")).map((a) => a.detail)).toEqual(["Masala Dosa"]);
      await api().patch(`/api/orders/items/${dosa._id}/serve`).set(bearer(owner));
      expect(await forOrder("Takeaway · Kiran")).toEqual([]);
    });
  });
});
