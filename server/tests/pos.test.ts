import { beforeAll, describe, expect, it } from "vitest";

import Order from "../src/models/Order";
import Restaurant from "../src/models/Restaurant";
import OrderItem from "../src/models/OrderItem";
import TableModel from "../src/models/Table";
import { api, bearer, createWorld, loginAdmin, loginChef, World } from "./fixtures";

let world: World;
let owner: string;

beforeAll(async () => {
  world = await createWorld();
  owner = await loginAdmin();
});

const createPos = (body: object, key?: string) =>
  api()
    .post("/api/pos/orders")
    .set({ ...bearer(owner), ...(key && { "Idempotency-Key": key }) })
    .send(body);

describe("short codes", () => {
  it("saves, rejects duplicates and bad codes, and clears a short code", async () => {
    const set = await api().put(`/api/food-items/${world.food.coffee}`).set(bearer(owner)).send({ shortCode: " fc " });
    expect(set.status).toBe(200);
    expect(set.body.shortCode).toBe("FC");

    const dup = await api().put(`/api/food-items/${world.food.dosa}`).set(bearer(owner)).send({ shortCode: "fc" });
    expect(dup.status).toBe(409);
    expect(dup.body.message).toBe("Short code FC is already used by Filter Coffee");

    const bad = await api().put(`/api/food-items/${world.food.dosa}`).set(bearer(owner)).send({ shortCode: "MD-1" });
    expect(bad.status).toBe(400);
    expect(bad.body.message).toBe("Short code must be 1 to 6 letters or digits");

    await api().put(`/api/food-items/${world.food.dosa}`).set(bearer(owner)).send({ shortCode: "MD" });
    await api().put(`/api/food-items/${world.food.vada}`).set(bearer(owner)).send({ shortCode: "MV" });
    const cleared = await api().put(`/api/food-items/${world.food.vada}`).set(bearer(owner)).send({ shortCode: "" });
    expect(cleared.body.shortCode).toBeUndefined();
    const reused = await api().put(`/api/food-items/${world.food.vada}`).set(bearer(owner)).send({ shortCode: "MV" });
    expect(reused.status).toBe(200);
  });
});

describe("POS menu", () => {
  it("lists visible items with short codes and modifiers, and answers 304 when unchanged", async () => {
    const res = await api().get("/api/pos/menu").set(bearer(owner));
    expect(res.status).toBe(200);
    expect(res.body.categories).toEqual([expect.objectContaining({ name: "Breakfast" })]);
    const names = res.body.items.map((i: { name: string }) => i.name);
    expect(names).toEqual(["Filter Coffee", "Masala Dosa", "Medu Vada"]);
    expect(res.body.items[0]).toMatchObject({ shortCode: "FC", price: 100, modifierGroups: [{ name: "Size" }] });
    // Every dish carries its picture address (empty when it has none) for the picture tiles.
    for (const item of res.body.items) expect(typeof item.imageUrl).toBe("string");

    const again = await api()
      .get("/api/pos/menu")
      .set({ ...bearer(owner), "If-None-Match": res.headers.etag });
    expect(again.status).toBe(304);
  });

  it("is for staff with Orders access only", async () => {
    const chef = await loginChef();
    expect((await api().get("/api/pos/menu").set(bearer(chef))).status).toBe(403);
    const manager = await loginAdmin("manager", "Manager@123");
    expect((await api().get("/api/pos/menu").set(bearer(manager))).status).toBe(200);
  });
});

describe("creating an order in one call", () => {
  it("creates a takeaway with its items and sends the KOT", async () => {
    const res = await createPos({
      orderType: "takeaway",
      items: [
        { foodItemId: world.food.coffee, quantity: 2, modifiers: [{ groupName: "Size", label: "Large" }] },
        { foodItemId: world.food.dosa, quantity: 1, note: "less oil" },
      ],
    });
    expect(res.status).toBe(201);
    expect(res.body.order).toMatchObject({ orderType: "takeaway", customerName: "Walk-in", status: "open" });
    expect(res.body.kot).toEqual({ round: 1, tokenNumber: expect.any(Number) });
    const items = await OrderItem.find({ orderId: res.body.order._id }).sort({ foodName: 1 }).lean();
    expect(items.map((i) => [i.foodName, i.quantity, i.unitPrice, i.kotRound])).toEqual([
      ["Filter Coffee", 2, 140, 1],
      ["Masala Dosa", 1, 120, 1],
    ]);
  });

  it("keeps the guest details staff asked for: name, members, phone and date of birth", async () => {
    const res = await createPos({
      orderType: "takeaway",
      customerName: "Meera",
      customerPhone: "+91 9845012345",
      customerBirthday: "07-21",
      members: 3,
      sendToKitchen: false,
      items: [{ foodItemId: world.food.dosa, quantity: 1 }],
    });
    expect(res.status).toBe(201);
    expect(res.body.order).toMatchObject({ customerName: "Meera", customerBirthday: "07-21", members: 3 });

    const bad = await createPos({
      orderType: "takeaway",
      customerBirthday: "13-40",
      sendToKitchen: false,
      items: [{ foodItemId: world.food.dosa, quantity: 1 }],
    });
    expect(bad.status).toBe(400);
  });

  it("can hold the items without sending them to the kitchen", async () => {
    const res = await createPos({
      orderType: "takeaway",
      customerName: "Ravi",
      sendToKitchen: false,
      items: [{ foodItemId: world.food.vada, quantity: 3 }],
    });
    expect(res.status).toBe(201);
    expect(res.body.kot).toBeNull();
    expect((await OrderItem.findOne({ orderId: res.body.order._id }))!.kotRound).toBeNull();
  });

  it("returns the same order when the request is retried", async () => {
    const body = {
      orderType: "takeaway",
      customerName: "Retry",
      items: [{ foodItemId: world.food.vada, quantity: 1 }],
    };
    const first = await createPos(body, "pos-retry-key-1");
    const second = await createPos(body, "pos-retry-key-1");
    expect(second.status).toBe(201);
    expect(second.body.order._id).toBe(first.body.order._id);
    expect(await Order.countDocuments({ customerName: "Retry" })).toBe(1);
  });

  it("seats a dine-in order on a table and refuses a second order on it", async () => {
    const res = await createPos({
      orderType: "dine-in",
      tableId: world.tableIds[0],
      members: 3,
      items: [{ foodItemId: world.food.dosa, quantity: 2 }],
    });
    expect(res.status).toBe(201);
    expect(res.body.order).toMatchObject({ customerName: "Guest", members: 3, tableId: world.tableIds[0] });
    expect((await TableModel.findById(world.tableIds[0]))!.status).toBe("occupied");

    const again = await createPos({
      orderType: "dine-in",
      tableId: world.tableIds[0],
      items: [{ foodItemId: world.food.dosa, quantity: 1 }],
    });
    expect(again.status).toBe(409);
    expect(again.body.message).toBe("This table is already occupied");

    const noTable = await createPos({ orderType: "dine-in", items: [{ foodItemId: world.food.dosa, quantity: 1 }] });
    expect(noTable.status).toBe(400);
    expect(noTable.body.message).toBe("Choose a table for a dine-in order");
  });

  it("creates nothing when an item is off the menu", async () => {
    const before = await Order.countDocuments();
    const res = await createPos({
      orderType: "takeaway",
      items: [
        { foodItemId: world.food.dosa, quantity: 1 },
        { foodItemId: world.food.hidden, quantity: 1 },
      ],
    });
    expect(res.status).toBe(404);
    expect(res.body.message).toBe("One of these items is no longer on the menu");
    expect(await Order.countDocuments()).toBe(before);
  });
});

describe("floor", () => {
  it("shows tables with their running order and the open takeaways", async () => {
    const res = await api().get("/api/pos/floor").set(bearer(owner));
    expect(res.status).toBe(200);
    const table = res.body.tables.find((t: { code: string }) => t.code === "tbl1");
    expect(table.status).toBe("occupied");
    expect(table.orders).toEqual([expect.objectContaining({ itemCount: 2, total: 240, unsent: 0, status: "open" })]);
    expect(res.body.tables.find((t: { code: string }) => t.code === "tbl2").orders).toEqual([]);

    const ravi = res.body.takeaways.find((o: { customerName: string }) => o.customerName === "Ravi");
    expect(ravi).toMatchObject({ itemCount: 3, total: 180, unsent: 1 });

    const orderId = ravi._id;
    await api().post(`/api/orders/${orderId}/kot/print`).set(bearer(owner));
    await api().patch(`/api/orders/${orderId}/pay`).set(bearer(owner)).send({ paymentMethod: "cash" });
    const after = await api().get("/api/pos/floor").set(bearer(owner));
    expect(after.body.takeaways.some((o: { _id: string }) => o._id === orderId)).toBe(false);
  });

  it("shows a billed order's saved grand total", async () => {
    const seated = (await api().get("/api/pos/floor").set(bearer(owner))).body.tables[0].orders[0];
    await api().post(`/api/orders/${seated._id}/bill`).set(bearer(owner)).send({});
    const res = await api().get("/api/pos/floor").set(bearer(owner));
    const table = res.body.tables[0];
    expect(table.status).toBe("awaiting_payment");
    expect(table.orders[0]).toMatchObject({ status: "billed", total: 252, invoiceNumber: expect.any(String) });
  });
});

describe("sending a bill on WhatsApp from the till", () => {
  it("uses a number typed at the till when the order has none", async () => {
    const order = await api().post("/api/orders/takeaway").set(bearer(owner)).send({ customerName: "No Phone" });
    const id = order.body._id as string;
    await api()
      .post(`/api/orders/${id}/items`)
      .set(bearer(owner))
      .send({ items: [{ foodItemId: world.food.dosa, quantity: 1 }] });
    await api().post(`/api/orders/${id}/kot/print`).set(bearer(owner));
    await api().post(`/api/orders/${id}/bill`).set(bearer(owner)).send({});

    const none = await api().post(`/api/bills/${id}/share`).set(bearer(owner)).send({});
    expect(none.status).toBe(200);
    expect(none.body.hasPhone).toBe(false);

    const typed = await api().post(`/api/bills/${id}/share`).set(bearer(owner)).send({ phone: "+91 98450 22222" });
    expect(typed.status).toBe(200);
    expect(typed.body.whatsappUrl).toMatch(/^https:\/\/wa\.me\/919845022222\?text=/);

    const bad = await api().post(`/api/bills/${id}/share`).set(bearer(owner)).send({ phone: "12345" });
    expect(bad.status).toBe(400);
    expect(bad.body.message).toBe("Enter a valid 10-digit mobile number");
  });
});

describe("POS without tables", () => {
  const items = () => [{ foodItemId: world.food.dosa, quantity: 1 }];

  it("starts a dine-in order without a table once tables are switched off, and says so on the menu", async () => {
    expect((await api().get("/api/pos/menu").set(bearer(owner))).body.billing.useTables).toBe(true);
    expect((await createPos({ orderType: "dine-in", items: items() })).status).toBe(400);

    await Restaurant.updateOne({ _id: world.restaurantId }, { $set: { "billingSettings.posUseTables": false } });
    try {
      const menu = await api().get("/api/pos/menu").set(bearer(owner));
      expect(menu.body.billing.useTables).toBe(false);

      const res = await createPos({ orderType: "dine-in", items: items(), sendToKitchen: false });
      expect(res.status).toBe(201);
      const order = await Order.findById(res.body.order._id);
      expect(order?.orderType).toBe("dine-in");
      expect(order?.tableId).toBeFalsy();

      // The running order shows up for the cashier like any order without a table.
      const floor = await api().get("/api/pos/floor").set(bearer(owner));
      expect(floor.body.takeaways.map((o: { _id: string }) => o._id)).toContain(res.body.order._id);
    } finally {
      await Restaurant.updateOne({ _id: world.restaurantId }, { $set: { "billingSettings.posUseTables": true } });
    }
  });

  it("is a setting only the settings page can change, and it must be on or off", async () => {
    const bad = await api()
      .put("/api/restaurant/settings")
      .set(bearer(owner))
      .send({ billingSettings: { posUseTables: "no" } });
    expect(bad.status).toBe(400);
    const ok = await api()
      .put("/api/restaurant/settings")
      .set(bearer(owner))
      .send({ billingSettings: { posUseTables: false } });
    expect(ok.status).toBe(200);
    expect((await api().get("/api/pos/menu").set(bearer(owner))).body.billing.useTables).toBe(false);
    await api().put("/api/restaurant/settings").set(bearer(owner)).send({ billingSettings: { posUseTables: true } });
  });
});

describe("removing a saved line before the kitchen has it", () => {
  it("needs no reason for a held takeaway, but asks for one once the KOT was sent", async () => {
    const held = await createPos({
      orderType: "takeaway",
      sendToKitchen: false,
      items: [
        { foodItemId: world.food.dosa, quantity: 1 },
        { foodItemId: world.food.vada, quantity: 2 },
      ],
    });
    expect(held.status).toBe(201);
    const detail = await api().get(`/api/orders/${held.body.order._id}`).set(bearer(owner));
    const [dosa, vada] = detail.body.items;
    expect(dosa.kotRound ?? null).toBeNull();

    const removed = await api().patch(`/api/orders/items/${dosa._id}/cancel`).set(bearer(owner)).send({});
    expect(removed.status).toBe(200);
    const after = await api().get(`/api/orders/${held.body.order._id}`).set(bearer(owner));
    expect(after.body.items.find((i: { _id: string }) => i._id === dosa._id).status).toBe("cancelled");
    expect(after.body.totals.subtotal).toBe(120);

    expect((await api().post(`/api/orders/${held.body.order._id}/kot/print`).set(bearer(owner))).status).toBe(200);
    const sent = await api().patch(`/api/orders/items/${vada._id}/cancel`).set(bearer(owner)).send({});
    expect(sent.status).toBe(400);
  });
});

describe("an order with no dishes left", () => {
  it("shows on the counter list with no items, and can be cancelled from there", async () => {
    const held = await createPos({
      orderType: "takeaway",
      sendToKitchen: false,
      items: [{ foodItemId: world.food.dosa, quantity: 1 }],
    });
    const id = held.body.order._id;
    const itemId = (await api().get(`/api/orders/${id}`).set(bearer(owner))).body.items[0]._id;
    await api().patch(`/api/orders/items/${itemId}/cancel`).set(bearer(owner)).send({});

    const floor = await api().get("/api/pos/floor").set(bearer(owner));
    const empty = floor.body.takeaways.find((o: { _id: string }) => o._id === id);
    expect(empty).toMatchObject({ itemCount: 0, total: 0, status: "open" });

    const cancelled = await api().patch(`/api/orders/${id}/cancel`).set(bearer(owner)).send({});
    expect(cancelled.status).toBe(200);
    const after = await api().get("/api/pos/floor").set(bearer(owner));
    expect(after.body.takeaways.map((o: { _id: string }) => o._id)).not.toContain(id);
  });
});
