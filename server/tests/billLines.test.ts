import { beforeAll, describe, expect, it } from "vitest";

import { baseUnitPrice, mergeBillLines, priceBreakup } from "../src/utils/billLines";
import { api, bearer, createWorld, loginAdmin, loginChef, World } from "./fixtures";

let world: World;
let owner: string;
let chef: string;

beforeAll(async () => {
  world = await createWorld();
  owner = await loginAdmin();
  chef = await loginChef();
});

const line = (over: object = {}) => ({
  foodName: "Ghee Thatte Podi Idli",
  quantity: 1,
  total: 70,
  unitPrice: 70,
  ...over,
});

describe("one invoice line per dish", () => {
  it("adds up the same dish at the same price in the same KOT, whatever the note, options or pack", () => {
    const merged = mergeBillLines([
      line({ quantity: 2, total: 140, kotRound: 1 }),
      line({ kotRound: 1 }),
      line({ kotRound: 1, note: "Less spicy", modifiers: [{ label: "Extra ghee" }], isPacked: true }),
    ]);
    expect(merged).toHaveLength(1);
    expect(merged[0]).toMatchObject({ quantity: 4, total: 280, complimentary: false });
  });

  it("keeps the same dish sent in another KOT on its own line", () => {
    const merged = mergeBillLines([line({ quantity: 2, total: 140, kotRound: 1 }), line({ kotRound: 1 }), line({ kotRound: 2 })]);
    expect(merged.map((m) => [(m as { kotRound?: number }).kotRound, m.quantity])).toEqual([[1, 3], [2, 1]]);
  });

  it("keeps different dishes, different prices and Jain apart", () => {
    const merged = mergeBillLines([line(), line({ foodName: "Vada" }), line({ unitPrice: 80, total: 80 }), line({ isJain: true })]);
    expect(merged).toHaveLength(4);
  });

  it("adds up free plates and marks the line complimentary only when every plate is free", () => {
    const part = mergeBillLines([line({ quantity: 2, total: 70, freeQty: 1 }), line()]);
    expect(part[0]).toMatchObject({ quantity: 3, total: 140, freeQty: 1, complimentary: false });
    const all = mergeBillLines([line({ quantity: 1, total: 0, complimentary: true }), line({ quantity: 2, total: 0, freeQty: 2 })]);
    expect(all[0]).toMatchObject({ quantity: 3, total: 0, freeQty: 3, complimentary: true });
  });

  it("shows a dish split in the kitchen as one line per KOT on the bill link", async () => {
    const order = await api().post("/api/orders/takeaway").set(bearer(owner)).send({ customerName: "Ravi", customerPhone: "9876543210" });
    const id = order.body._id as string;
    for (const items of [
      [{ foodItemId: world.food.dosa, quantity: 3 }],
      [{ foodItemId: world.food.dosa, quantity: 2, note: "Less spicy" }],
    ]) {
      await api().post(`/api/orders/${id}/items`).set(bearer(owner)).send({ items });
      await api().post(`/api/orders/${id}/kot/print`).set(bearer(owner));
    }
    // Two plates of the first KOT are served one by one in the kitchen: the line splits there, not on the bill.
    const first = ((await api().get(`/api/orders/${id}`).set(bearer(owner))).body.items as { _id: string; kotRound: number }[]).find(
      (i) => i.kotRound === 1
    )!;
    await api().patch(`/api/orders/items/${first._id}/serve`).set(bearer(chef)).send({ quantity: 1 });
    await api().patch(`/api/orders/items/${first._id}/serve`).set(bearer(chef)).send({ quantity: 1 });
    await api().post(`/api/orders/${id}/bill`).set(bearer(owner)).send({});
    const share = await api().post(`/api/bills/${id}/share`).set(bearer(owner));
    const bill = await api().get(`/api/bills/public/${share.body.url.split("/bill/")[1]}`);
    const items = bill.body.items as { quantity: number; total: number; unitPrice: number }[];
    // Two KOTs, two lines: 3 from the first and 2 from the second.
    expect(items.map((i) => i.quantity).sort()).toEqual([2, 3]);
    expect(items.every((i) => i.total === i.unitPrice * i.quantity)).toBe(true);
  });
});

describe("priceBreakup", () => {
  it("lists each option's extra (not the base price), and nothing for a plain dish", () => {
    expect(
      priceBreakup({ unitPrice: 135, modifiers: [{ label: "Large", priceDelta: 20 }, { label: "Cheese", priceDelta: 15 }, { label: "Mild", priceDelta: 0 }] }),
    ).toEqual([
      { label: "Large", amount: 20 },
      { label: "Cheese", amount: 15 },
      { label: "Mild", amount: null },
    ]);
    expect(priceBreakup({ unitPrice: 100, modifiers: [{ label: "Mild", priceDelta: 0 }] })).toEqual([]);
    expect(priceBreakup({ unitPrice: 100 })).toEqual([]);
  });
});

describe("baseUnitPrice", () => {
  it("is the price without the priced options", () => {
    expect(baseUnitPrice({ unitPrice: 255, modifiers: [{ priceDelta: 45 }] })).toBe(210);
    expect(baseUnitPrice({ unitPrice: 100 })).toBe(100);
  });
});
