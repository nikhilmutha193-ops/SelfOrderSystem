import { beforeAll, describe, expect, it } from "vitest";

import Category from "../src/models/Category";
import FoodItem from "../src/models/FoodItem";
import OrderItem from "../src/models/OrderItem";
import PrintJob from "../src/models/PrintJob";
import { decodeEscPos } from "../src/utils/escposPreview";
import { splitKotTickets } from "../src/utils/kotGroups";
import { api, bearer, counterOrder, createWorld, loginAdmin, World } from "./fixtures";

let world: World;
let owner: string;
let drinksId: string;
let breakfastId: string;

beforeAll(async () => {
  world = await createWorld({ guestOrderMode: "accept" });
  owner = await loginAdmin();
  const drinks = await Category.create({ restaurantId: world.restaurantId, name: "Drinks", isActive: true });
  drinksId = drinks._id.toString();
  await FoodItem.updateOne({ _id: world.food.coffee }, { categoryId: drinks._id });
  breakfastId = String((await FoodItem.findById(world.food.dosa))!.categoryId);
  const agent = await api().post("/api/printing/agents").set(bearer(owner)).send({ name: "PC" });
  await api()
    .post("/api/printing/printers")
    .set(bearer(owner))
    .send({ name: "All", agentId: agent.body.agentId, connection: { type: "network", host: "127.0.0.1", port: 9 }, printsUnroutedKots: true });
});

const setKot = (kotSettings: object) => api().put("/api/restaurant/settings").set(bearer(owner)).send({ kotSettings });
const jobsOf = async (orderId: string) =>
  (await PrintJob.find({ orderId, kind: "kot" }).sort({ _id: 1 }).lean()).map((j) => ({
    title: j.title,
    text: (decodeEscPos(Buffer.from(j.data, "base64")) as { kind: string; runs?: { text: string }[] }[])
      .filter((l) => l.kind === "text")
      .map((l) => (l.runs ?? []).map((r) => r.text).join("")),
  }));
const order = () =>
  counterOrder(owner, [
    { foodItemId: world.food.dosa, quantity: 1 },
    { foodItemId: world.food.coffee, quantity: 2 },
    { foodItemId: world.food.vada, quantity: 1 },
  ]);

describe("cutting a round into tickets", () => {
  it("gives each dish of a chosen category its own ticket, or one per plate", () => {
    const items = [
      { foodName: "Dosa", categoryId: "a", categoryName: "Breakfast", quantity: 1, total: 120 },
      { foodName: "Coffee", categoryId: "d", categoryName: "Drinks", quantity: 2, total: 80, freeQty: 1 },
      { foodName: "Vada", categoryId: "a", categoryName: "Breakfast", quantity: 1, total: 60 },
    ];
    const perDish = splitKotTickets(items, { dishTicketCategoryIds: ["d"] });
    expect(perDish.map((t) => t.items.map((i) => i.foodName))).toEqual([["Dosa", "Vada"], ["Coffee"]]);
    expect(perDish.map((t) => t.own)).toEqual([false, true]);

    const perPlate = splitKotTickets(items, { dishTicketCategoryIds: ["d"], dishTicketPerPlate: true });
    expect(perPlate.map((t) => t.items.map((i) => `${i.quantity} ${i.foodName}`))).toEqual([["1 Dosa", "1 Vada"], ["1 Coffee"], ["1 Coffee"]]);
    // The free plate and the price are shared out over the plates.
    expect(perPlate.slice(1).map((t) => [t.items[0].freeQty, t.items[0].total])).toEqual([[1, 40], [0, 40]]);

    const split = splitKotTickets(items, { splitByCategory: true, dishTicketCategoryIds: ["d"] });
    expect(split.map((t) => t.label)).toEqual(["Breakfast", "Drinks"]);
    expect(splitKotTickets(items, {})).toHaveLength(1);
  });
});

describe("one ticket for each dish (Settings → Kitchen tickets)", () => {
  it("prints each dish of the category on its own ticket with the same token, numbered", async () => {
    expect((await setKot({ dishTicketCategoryIds: [drinksId] })).status).toBe(200);
    const id = await order();
    const items = await OrderItem.find({ orderId: id }).lean();
    expect(new Set(items.map((i) => i.tokenNumber)).size).toBe(1);
    const jobs = await jobsOf(id);
    expect(jobs).toHaveLength(2);
    const token = items[0].tokenNumber;
    expect(jobs.every((j) => j.text.some((t) => t.includes(`TOKEN ${token}`)))).toBe(true);
    expect(jobs.map((j) => j.text.find((t) => t.startsWith("Ticket")))).toEqual(["Ticket 1 of 2", "Ticket 2 of 2"]);
    expect(jobs[0].text.some((t) => t.includes("Masala Dosa")) && jobs[0].text.some((t) => t.includes("Medu Vada"))).toBe(true);
    expect(jobs[1].text.some((t) => t.includes("2 x") && t.includes("Coffee"))).toBe(true);
    expect(jobs[1].title).toContain("Coffee");
  });

  it("prints one ticket for each plate when asked, and the reprint follows the same rule", async () => {
    expect((await setKot({ dishTicketPerPlate: true })).status).toBe(200);
    const id = await order();
    const jobs = await jobsOf(id);
    expect(jobs).toHaveLength(3);
    expect(jobs.slice(1).every((j) => j.text.some((t) => t.includes("1 x") && t.includes("Coffee")))).toBe(true);
    expect(jobs.map((j) => j.text.find((t) => t.startsWith("Ticket")))).toEqual(["Ticket 1 of 3", "Ticket 2 of 3", "Ticket 3 of 3"]);

    const reprint = await api().post(`/api/orders/${id}/kot/1/reprint`).set(bearer(owner)).send({});
    expect(reprint.status).toBe(200);
    expect(await PrintJob.countDocuments({ orderId: id, kind: "kot" })).toBe(6);

    // The PDF ticket (no printer) is a page for each ticket.
    const pdf = await api()
      .get(`/api/orders/${id}/kot/1/pdf`)
      .set(bearer(owner))
      .buffer(true)
      .parse((r, cb) => {
        const chunks: Buffer[] = [];
        r.on("data", (c: Buffer) => chunks.push(c));
        r.on("end", () => cb(null, Buffer.concat(chunks)));
      });
    expect(pdf.status).toBe(200);
    expect(((pdf.body as Buffer).toString("latin1").match(/MediaBox/g) || []).length).toBe(3);

    // A single dish reprinted on its own stays one ticket, with no numbering.
    const coffee = (await OrderItem.findOne({ orderId: id, foodItemId: world.food.coffee }))!;
    const before = await PrintJob.countDocuments({ orderId: id, kind: "kot" });
    await api().post(`/api/orders/${id}/kot/1/reprint`).set(bearer(owner)).send({ itemId: coffee._id.toString() });
    const after = await PrintJob.find({ orderId: id, kind: "kot" }).sort({ _id: 1 }).lean();
    expect(after.length - before).toBe(1);
  });

  it("refuses a category that is also merged, and prints as before once cleared", async () => {
    const both = await setKot({ splitByCategory: true, categoryGroups: [{ categoryIds: [breakfastId, drinksId] }] });
    expect(both.status).toBe(400);
    expect(both.body.message).toMatch(/can't be merged onto a shared ticket and printed one dish per ticket/);
    expect((await setKot({ dishTicketCategoryIds: ["nope"] })).status).toBe(400);

    expect((await setKot({ dishTicketCategoryIds: [], dishTicketPerPlate: false })).status).toBe(200);
    const id = await order();
    const jobs = await jobsOf(id);
    expect(jobs).toHaveLength(1);
    expect(jobs[0].text.some((t) => t.startsWith("Ticket"))).toBe(false);
  });
});
