import { beforeAll, describe, expect, it } from "vitest";

import { api, bearer, createWorld, loginAdmin, World } from "./fixtures";

let world: World;
let owner: string;

beforeAll(async () => {
  world = await createWorld();
  owner = await loginAdmin();
});

const bill = async () => {
  const order = await api().post("/api/orders/takeaway").set(bearer(owner)).send({ customerName: "Ravi" });
  const id = order.body._id as string;
  await api().post(`/api/orders/${id}/items`).set(bearer(owner)).send({ items: [{ foodItemId: world.food.dosa, quantity: 1 }] });
  await api().post(`/api/orders/${id}/kot/print`).set(bearer(owner));
  return (await api().post(`/api/orders/${id}/bill`).set(bearer(owner)).send({})).body.bill.sac as string;
};

describe("SAC code in Invoice settings", () => {
  it("is used on new bills, refuses a bad code, and falls back to 996331 when empty", async () => {
    const set = (sacCode: string) => api().put("/api/restaurant/settings").set(bearer(owner)).send({ invoiceSettings: { sacCode } });
    expect(await bill()).toBe("996331");
    expect((await set("99AB")).status).toBe(400);
    expect((await set("123")).status).toBe(400);
    expect((await set("996332")).status).toBe(200);
    expect(await bill()).toBe("996332");
    expect((await set("")).status).toBe(200);
    expect(await bill()).toBe("996331");
  });
});
