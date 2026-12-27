import { beforeAll, describe, expect, it } from "vitest";

import Order from "../src/models/Order";
import OrderItem from "../src/models/OrderItem";
import Restaurant from "../src/models/Restaurant";
import TableModel from "../src/models/Table";
import { encryptTableToken } from "../src/utils/tableToken";
import { api, bearer, createWorld, loginAdmin, seatTable, World } from "./fixtures";

let world: World;
let owner: string;

beforeAll(async () => {
  world = await createWorld();
  owner = await loginAdmin();
});

const tableStatus = async (n: number) => (await TableModel.findById(world.tableIds[n - 1]))!.status;
const leave = (token: string) => api().patch("/api/tables/session/release").set(bearer(token));

/** A guest at table n orders a dosa and the KOT goes to the kitchen; nothing is cooked or served. */
async function orderAndSend(n: number) {
  const seat = await seatTable(n);
  await api().post(`/api/orders/${seat.orderId}/items`).set(bearer(seat.token)).send({ items: [{ foodItemId: world.food.dosa, quantity: 1 }] });
  return seat;
}

describe("a guest leaving after paying", () => {
  it("restaurant flow: paying frees the table and ends the guest's session by itself", async () => {
    const seat = await orderAndSend(1);
    await api().post(`/api/orders/${seat.orderId}/kot/print`).set(bearer(owner));
    expect((await api().patch(`/api/orders/${seat.orderId}/pay`).set(bearer(owner)).send({ paymentMethod: "cash" })).status).toBe(200);
    expect(await tableStatus(1)).toBe("available");
    expect((await leave(seat.token)).status).toBe(401);
  });

  it("pay first: can leave once paid, even before the kitchen marks the dish served", async () => {
    await Restaurant.updateOne({ _id: world.restaurantId }, { $set: { serviceFlow: "cafe" } });
    try {
      const seat = await orderAndSend(2);
      // Unpaid: the table stays with the guest.
      const early = await leave(seat.token);
      expect(early.status).toBe(409);
      expect(early.body.message).toMatch(/once an order is placed/);

      expect((await api().patch(`/api/orders/${seat.orderId}/pay`).set(bearer(owner)).send({ paymentMethod: "cash" })).status).toBe(200);
      expect(await tableStatus(2)).toBe("occupied");
      const dish = await OrderItem.findOne({ orderId: seat.orderId, status: { $ne: "cancelled" } });
      expect(dish!.status).not.toBe("served");

      const left = await leave(seat.token);
      expect(left.status).toBe(200);
      expect(left.body).toMatchObject({ released: true, awaitingPayment: false });
      expect(await tableStatus(2)).toBe("available");
      // The paid dish is still the kitchen's to make, and the guest's sign-in has ended.
      expect((await Order.findById(seat.orderId))!.status).toBe("closed");
      expect((await OrderItem.findById(dish!._id))!.status).toBe(dish!.status);
      const queue = await api().get("/api/orders/kot/queue").set(bearer(owner));
      expect(JSON.stringify(queue.body)).toContain(seat.orderId);
      expect((await api().get("/api/tables/session").set(bearer(seat.token))).status).toBe(401);
    } finally {
      await Restaurant.updateOne({ _id: world.restaurantId }, { $set: { serviceFlow: "restaurant" } });
    }
  });

  it("pay first: a second, unpaid round still keeps the table", async () => {
    await Restaurant.updateOne({ _id: world.restaurantId }, { $set: { serviceFlow: "cafe" } });
    try {
      const seat = await orderAndSend(3);
      await api().patch(`/api/orders/${seat.orderId}/pay`).set(bearer(owner)).send({ paymentMethod: "cash" });
      // The guest orders again on the same session: a new, unpaid order.
      const next = await api().post("/api/orders/dine-in").set(bearer(seat.token)).send({ customerName: "Asha", members: 2 });
      expect(next.status).toBe(201);
      await api().post(`/api/orders/${next.body.order._id}/items`).set(bearer(next.body.token)).send({ items: [{ foodItemId: world.food.vada, quantity: 1 }] });
      expect((await leave(next.body.token)).status).toBe(409);
      expect(await tableStatus(3)).toBe("occupied");
    } finally {
      await Restaurant.updateOne({ _id: world.restaurantId }, { $set: { serviceFlow: "restaurant" } });
    }
  });
});

describe("a guest who has just signed in and ordered nothing", () => {
  const qrLogin = (n: number, extra: object = {}) =>
    api().post("/api/auth/table/login").send({ token: encryptTableToken(world.tableIds[n - 1], world.restaurantId), ...extra });

  it("leaves and the table is free, by code or by QR", async () => {
    const byCode = await api().post("/api/auth/table/login").send({ code: "tbl1", password: "pass1" });
    expect(byCode.status).toBe(200);
    expect(await tableStatus(1)).toBe("occupied");
    expect((await leave(byCode.body.token)).body).toMatchObject({ released: true });
    expect(await tableStatus(1)).toBe("available");

    const byQr = await qrLogin(2);
    expect(byQr.status).toBe(200);
    expect((await leave(byQr.body.token)).body).toMatchObject({ released: true });
    expect(await tableStatus(2)).toBe("available");
  });

  it("scanning the same QR again carries on with the same visit, which can still be left", async () => {
    // An earlier test left an unsent order on table 3; staff release it first.
    await api().patch(`/api/tables/${world.tableIds[2]}/release`).set(bearer(owner));
    expect(await tableStatus(3)).toBe("available");
    const first = await qrLogin(3);
    const again = await qrLogin(3, { currentTableId: world.tableIds[2] });
    expect(again.status).toBe(200);
    const session = (t: string) => JSON.parse(Buffer.from(t.split(".")[1], "base64url").toString()).sessionId;
    expect(session(again.body.token)).toBe(session(first.body.token));
    // Both sign-ins are the same visit, so either can leave it.
    expect((await leave(again.body.token)).body).toMatchObject({ released: true });
    expect(await tableStatus(3)).toBe("available");
  });

  it("still asks continue or new once something is ordered, and keeps other phones out", async () => {
    const seat = await orderAndSend(1);
    const again = await api()
      .post("/api/auth/table/login")
      .send({ token: encryptTableToken(world.tableIds[0], world.restaurantId), currentTableId: world.tableIds[0] });
    expect(again.status).toBe(409);
    expect(again.body.message).toBe("You already have an order in progress at this table");
    const other = await api().post("/api/auth/table/login").send({ token: encryptTableToken(world.tableIds[0], world.restaurantId) });
    expect(other.status).toBe(409);
    expect(other.body.message).toBe("This table is already occupied");
    await api().patch(`/api/tables/${world.tableIds[0]}/release`).set(bearer(owner));
    expect(seat.orderId).toBeTruthy();
  });
});
