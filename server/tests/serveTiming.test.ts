import { beforeAll, describe, expect, it } from "vitest";

import Category from "../src/models/Category";
import OrderItem from "../src/models/OrderItem";
import { mergeKotLines, serveWhenTag } from "../src/utils/kotLines";
import { api, bearer, createWorld, loginAdmin, World } from "./fixtures";

let world: World;
let owner: string;

beforeAll(async () => {
  world = await createWorld();
  owner = await loginAdmin();
});

const posOrder = (body: object) => api().post("/api/pos/orders").set(bearer(owner)).send(body);

describe("serving before or after the meal", () => {
  it("is saved only for a category that asks it, and ignored for the others", async () => {
    // The category of the fixture dishes does not ask: the answer is dropped.
    const plain = await posOrder({
      orderType: "takeaway",
      sendToKitchen: false,
      items: [{ foodItemId: world.food.dosa, quantity: 1, serveWhen: "after" }],
    });
    expect(plain.status).toBe(201);
    expect((await OrderItem.findOne({ orderId: plain.body.order._id }))?.serveWhen ?? null).toBeNull();

    // Switch it on through the category endpoint, as the admin page does.
    const cat = await Category.findOne({ name: "Breakfast" });
    const saved = await api().put(`/api/categories/${cat!._id}`).set(bearer(owner)).send({ askServeTiming: true });
    expect(saved.status).toBe(200);
    expect(saved.body.askServeTiming).toBe(true);

    const asked = await posOrder({
      orderType: "takeaway",
      sendToKitchen: false,
      items: [
        { foodItemId: world.food.dosa, quantity: 1, serveWhen: "before" },
        { foodItemId: world.food.vada, quantity: 1 },
      ],
    });
    expect(asked.status).toBe(201);
    const items = await OrderItem.find({ orderId: asked.body.order._id }).sort({ createdAt: 1 });
    // A dish that was not asked about (no answer sent) is served after the meal.
    expect(items.map((i) => i.serveWhen ?? null)).toEqual(["before", "after"]);

    // The POS menu tells the screen to ask, and a wrong value is refused.
    const menu = await api().get("/api/pos/menu").set(bearer(owner));
    expect(menu.body.items.every((i: { askServeTiming: boolean }) => i.askServeTiming)).toBe(true);
    const bad = await posOrder({ orderType: "takeaway", sendToKitchen: false, items: [{ foodItemId: world.food.dosa, quantity: 1, serveWhen: "never" }] });
    expect(bad.status).toBe(400);
  });

  it("keeps before and after plates on separate kitchen lines, and tags them", () => {
    const base = { foodName: "Lassi", quantity: 1 };
    const lines = mergeKotLines([
      { ...base, serveWhen: "before" as const },
      { ...base, serveWhen: "with" as const },
      { ...base, serveWhen: "after" as const },
      { ...base, serveWhen: "after" as const },
    ]);
    expect(lines.map((l) => [l.serveWhen, l.quantity])).toEqual([["before", 1], ["with", 1], ["after", 2]]);
    expect(serveWhenTag("with")).toBe(" (WITH MEAL)");
    expect(serveWhenTag("before")).toBe(" (BEFORE MEAL)");
    expect(serveWhenTag("after")).toBe(" (AFTER MEAL)");
    expect(serveWhenTag(null)).toBe("");
  });
});
