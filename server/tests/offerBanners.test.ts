import { beforeAll, describe, expect, it } from "vitest";

import { api, bearer, createWorld, loginAdmin } from "./fixtures";

let owner: string;

beforeAll(async () => {
  await createWorld();
  owner = await loginAdmin();
});

const HOUR = 3600_000;
const iso = (offset: number) => new Date(Date.now() + offset).toISOString();
const create = (body: object) =>
  api().post("/api/banners").set(bearer(owner)).send({ desktopImageUrl: "/uploads/x/Banner/a.png", ...body });
const landingTitles = async () =>
  ((await api().get("/api/landing")).body.banners as { title: string }[]).map((b) => b.title);

describe("offer banners: how often, dates and delay", () => {
  it("a banner saved without the new settings shows once a day with no dates, as before", async () => {
    const res = await create({ title: "Plain" });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ showFrequency: "daily", startAt: null, endAt: null, delaySeconds: 0 });
  });

  it("keeps how often, the dates and the delay", async () => {
    const res = await create({
      title: "Weekend",
      showFrequency: "session",
      startAt: iso(-HOUR),
      endAt: iso(48 * HOUR),
      delaySeconds: 5,
    });
    expect(res.status).toBe(201);
    expect(res.body.showFrequency).toBe("session");
    expect(res.body.delaySeconds).toBe(5);
    expect(new Date(res.body.endAt).getTime()).toBeGreaterThan(Date.now());
  });

  it("refuses a wrong frequency, a bad delay, a bad date and an end before the start", async () => {
    expect((await create({ showFrequency: "hourly" })).body.message).toMatch(/how often/);
    expect((await create({ delaySeconds: 31 })).body.message).toMatch(/0 to 30 seconds/);
    expect((await create({ startAt: "not a date" })).body.message).toMatch(/start date is not a valid/);
    const reversed = await create({ startAt: iso(2 * HOUR), endAt: iso(HOUR) });
    expect(reversed.status).toBe(400);
    expect(reversed.body.message).toBe("The end date must be after the start date");
  });

  it("an update checks the end against the start already saved, and empty clears a date", async () => {
    const made = (await create({ title: "Edit me", startAt: iso(HOUR) })).body;
    const bad = await api().put(`/api/banners/${made._id}`).set(bearer(owner)).send({ endAt: iso(-HOUR) });
    expect(bad.status).toBe(400);
    const cleared = await api()
      .put(`/api/banners/${made._id}`)
      .set(bearer(owner))
      .send({ startAt: "", showFrequency: "always" });
    expect(cleared.status).toBe(200);
    expect(cleared.body).toMatchObject({ startAt: null, showFrequency: "always" });
  });

  it("the landing page gets only the offers whose dates include now", async () => {
    await create({ title: "Not yet", startAt: iso(5 * HOUR) });
    await create({ title: "Over", startAt: iso(-48 * HOUR), endAt: iso(-HOUR) });
    await create({ title: "Live now", startAt: iso(-HOUR), endAt: iso(HOUR) });
    const titles = await landingTitles();
    expect(titles).toContain("Live now");
    expect(titles).toContain("Plain");
    expect(titles).toContain("Edit me");
    expect(titles).not.toContain("Not yet");
    expect(titles).not.toContain("Over");
  });
});
