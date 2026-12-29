import { beforeAll, describe, expect, it } from "vitest";

import Admin from "../src/models/Admin";
import { hashPassword } from "../src/utils/password";
import { api, bearer, createWorld, loginAdmin, World } from "./fixtures";

// Who may see and change the godown (Admin Users → Godown): none hides it, view shows it, edit also changes it.
let world: World;
let owner: string;
let rice = "";
let firstPurchase = "";

const inv = (path: string) => `/api/inventory${path}`;
const get = (path: string, token: string) => api().get(inv(path)).set(bearer(token));
const post = (path: string, token: string, body: object) => api().post(inv(path)).set(bearer(token)).send(body);
const item = async (token: string) => (await get("/items", token)).body.find((i: { name: string }) => i.name === "Rice");

async function newLogin(username: string, permissions: Record<string, string>, modulesVersion?: number) {
  if (modulesVersion === undefined) {
    const res = await api().post("/api/admins").set(bearer(owner)).send({ username, password: "Store@123", permissions });
    expect(res.status).toBe(201);
  } else {
    // A login saved before the godown had its own access.
    await Admin.create({
      restaurantId: world.restaurantId,
      username,
      passwordHash: await hashPassword("Store@123"),
      securityQuestion: "q",
      securityAnswerHash: await hashPassword("a"),
      permissions: new Map(Object.entries(permissions)),
      modulesVersion,
    });
  }
  return loginAdmin(username, "Store@123");
}

let store: string; // Inventory, no access to the godown
let looker: string; // Inventory, may view the godown
let legacy: string; // saved before the godown had its own access

beforeAll(async () => {
  world = await createWorld();
  owner = await loginAdmin();
  rice = (await post("/items", owner, { name: "Rice", unit: "g", purchaseUnit: "kg", purchaseFactor: 1000 })).body._id;
  expect((await api().put(inv("/settings")).set(bearer(owner)).send({ godown: true })).status).toBe(200);
  // 5 kg bought into the godown, 1 kg moved to the kitchen.
  const purchase = await post("/purchases", owner, { lines: [{ stockItemId: rice, quantity: 5, unitPrice: 60 }] });
  expect(purchase.status).toBe(201);
  firstPurchase = purchase.body._id;
  expect((await post("/transfers", owner, { from: "godown", to: "kitchen", lines: [{ stockItemId: rice, quantity: 1000 }] })).status).toBe(201);
  expect((await post("/disposals", owner, { stockItemId: rice, quantity: 100, reason: "spoiled", store: "godown" })).status).toBe(201);

  store = await newLogin("store", { inventory: "edit" });
  looker = await newLogin("looker", { inventory: "edit", godown: "view" });
  legacy = await newLogin("legacy", { inventory: "edit" }, 2);
});

describe("a login with no access to the godown", () => {
  it("sees the kitchen's stock and none of the godown's", async () => {
    expect(await item(owner)).toMatchObject({ onHand: 1000, godownOnHand: 3900, totalOnHand: 4900 });
    expect(await item(store)).toMatchObject({ onHand: 1000, godownOnHand: 0, godownValue: 0, totalOnHand: 1000 });
    expect((await get("/settings", store)).body).toMatchObject({ godown: true, godownAccess: "none" });
  });

  it("cannot read or move the godown's stock", async () => {
    expect((await get("/transfers", store)).status).toBe(403);
    const move = await post("/transfers", store, { from: "godown", to: "kitchen", lines: [{ stockItemId: rice, quantity: 10 }] });
    expect(move.status).toBe(403);
    expect(move.body.message).toBe("You don't have access to the godown");
    expect((await post("/movements", store, { stockItemId: rice, type: "adjustment", quantity: 5, store: "godown", note: "x" })).status).toBe(403);
    expect((await post("/disposals", store, { stockItemId: rice, quantity: 5, reason: "spoiled", store: "godown" })).status).toBe(403);
    expect((await post("/purchases", store, { store: "godown", lines: [{ stockItemId: rice, quantity: 1, unitPrice: 60 }] })).status).toBe(403);
    expect((await api().put(inv("/settings")).set(bearer(store)).send({ godown: false })).status).toBe(403);
    // Nothing changed.
    expect(await item(owner)).toMatchObject({ onHand: 1000, godownOnHand: 3900 });
  });

  it("does not see the godown in an item's history, the disposals or the purchase register", async () => {
    const own = (await get(`/items/${rice}/movements`, owner)).body.movements;
    expect(own.some((m: { store?: string }) => m.store === "godown")).toBe(true);
    const seen = (await get(`/items/${rice}/movements`, store)).body;
    expect(seen.movements.some((m: { store?: string }) => m.store === "godown")).toBe(false);
    expect(seen.movements.length).toBeGreaterThan(0); // the kitchen's side of the move is still there
    expect(seen.item).toMatchObject({ godownOnHand: 0, totalOnHand: 1000 });

    expect((await get("/disposals", owner)).body.rows).toHaveLength(1);
    expect((await get("/disposals", store)).body.rows).toHaveLength(0);

    const register = (await get("/purchases", store)).body.purchases;
    expect(register).toHaveLength(1);
    expect(register[0].store).toBeUndefined();
    expect((await get("/purchases", owner)).body.purchases[0].store).toBe("godown");
  });

  it("can still record a purchase and the stock keeper's other work", async () => {
    // With a godown kept, a purchase goes into it, whoever records it.
    const bought = await post("/purchases", store, { lines: [{ stockItemId: rice, quantity: 1, unitPrice: 60 }] });
    expect(bought.status).toBe(201);
    expect(await item(owner)).toMatchObject({ onHand: 1000, godownOnHand: 4900 });
    expect(await item(store)).toMatchObject({ onHand: 1000, godownOnHand: 0 });
    expect((await api().put(inv("/settings")).set(bearer(store)).send({ autoSoldOut: true })).status).toBe(200);
    // The kitchen's own stock is theirs to correct.
    expect((await post("/movements", store, { stockItemId: rice, type: "adjustment", quantity: -50, note: "spilled" })).status).toBe(201);
    expect(await item(store)).toMatchObject({ onHand: 950 });
  });

  it("is not told what the godown holds when a purchase can't be deleted", async () => {
    // The first purchase's stock was partly moved and thrown away already.
    expect((await post("/transfers", owner, { from: "godown", to: "kitchen", lines: [{ stockItemId: rice, quantity: 4900 }] })).status).toBe(201);
    const refused = await api().delete(inv(`/purchases/${firstPurchase}`)).set(bearer(store));
    expect(refused.status).toBe(409);
    expect(refused.body.message).toBe("Can't delete this purchase: some of what it added of Rice was already used, thrown away or moved.");
    const told = await api().delete(inv(`/purchases/${firstPurchase}`)).set(bearer(owner));
    expect(told.status).toBe(409);
    expect(told.body.message).toContain("is in the godown now");
  });
});

describe("a login that may only view the godown", () => {
  it("sees it, and cannot change it", async () => {
    // The owner put the godown's stock back: 4900 g moved over above, so move some back.
    expect((await post("/transfers", owner, { from: "kitchen", to: "godown", lines: [{ stockItemId: rice, quantity: 900 }] })).status).toBe(201);
    expect(await item(looker)).toMatchObject({ godownOnHand: 900 });
    expect((await get("/transfers", looker)).status).toBe(200);
    expect((await get("/settings", looker)).body.godownAccess).toBe("view");

    const move = await post("/transfers", looker, { from: "godown", to: "kitchen", lines: [{ stockItemId: rice, quantity: 10 }] });
    expect(move.status).toBe(403);
    expect(move.body.message).toBe("You can only view the godown, not change it");
    expect((await post("/disposals", looker, { stockItemId: rice, quantity: 5, reason: "spoiled", store: "godown" })).status).toBe(403);
    expect((await api().put(inv("/settings")).set(bearer(looker)).send({ godown: false })).status).toBe(403);
    // The kitchen is still theirs.
    expect((await post("/disposals", looker, { stockItemId: rice, quantity: 5, reason: "spoiled" })).status).toBe(201);
  });
});

describe("logins saved before the godown had its own access", () => {
  it("keep it, as their Inventory level", async () => {
    expect((await get("/settings", legacy)).body.godownAccess).toBe("edit");
    expect(await item(legacy)).toMatchObject({ godownOnHand: 900 });
    expect((await post("/transfers", legacy, { from: "godown", to: "kitchen", lines: [{ stockItemId: rice, quantity: 100 }] })).status).toBe(201);
  });

  it("lose it once the owner saves the login's access without it", async () => {
    const list = (await api().get("/api/admins").set(bearer(owner))).body;
    const legacyId = list.find((a: { username: string }) => a.username === "legacy").id;
    expect(list.find((a: { username: string }) => a.username === "legacy").permissions).toMatchObject({ inventory: "edit", godown: "edit" });

    const saved = await api().put(`/api/admins/${legacyId}/permissions`).set(bearer(owner)).send({ permissions: { inventory: "edit" } });
    expect(saved.status).toBe(200);
    expect(saved.body.permissions.godown).toBeUndefined();
    expect((await get("/transfers", legacy)).status).toBe(403);
    expect(await item(legacy)).toMatchObject({ godownOnHand: 0 });
  });
});

describe("giving a login the godown", () => {
  it("takes effect at once and is what the login's profile says", async () => {
    const list = (await api().get("/api/admins").set(bearer(owner))).body;
    const storeId = list.find((a: { username: string }) => a.username === "store").id;
    const me = await api().get("/api/auth/admin/me").set(bearer(store));
    expect(me.body.permissions.godown).toBeUndefined();

    expect((await api().put(`/api/admins/${storeId}/permissions`).set(bearer(owner)).send({ permissions: { inventory: "edit", godown: "edit" } })).status).toBe(200);
    expect((await get("/transfers", store)).status).toBe(200);
    expect((await api().get("/api/auth/admin/me").set(bearer(store))).body.permissions.godown).toBe("edit");
    expect(await item(store)).toMatchObject({ godownOnHand: 800 });
  });

  it("is a module the Admin Users page can list", async () => {
    const modules = (await api().get("/api/admins/modules").set(bearer(owner))).body;
    expect(modules.godown).toBe("Godown (backup store)");
    expect(Object.keys(modules).indexOf("godown")).toBe(Object.keys(modules).indexOf("inventory") + 1);
  });
});
