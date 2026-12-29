import { beforeAll, describe, expect, it } from "vitest";

import { api, bearer, createWorld, loginAdmin } from "./fixtures";

let owner: string;

beforeAll(async () => {
  await createWorld();
  owner = await loginAdmin();
});

const KEYS = [
  "navOrder",
  "tiffinButton",
  "reelsFollow",
  "postsFollow",
  "reelPlay",
  "reviewArrows",
  "bandButton",
  "directions",
  "outletMenu",
  "orderCardButton",
];

const content = async () => (await api().get("/api/restaurant/landing-content").set(bearer(owner))).body;
const save = (body: object) => api().put("/api/restaurant/landing-content").set(bearer(owner)).send(body);

describe("the landing page buttons switches", () => {
  it("start with every button shown", async () => {
    const { buttons } = await content();
    expect(Object.keys(buttons).sort()).toEqual([...KEYS].sort());
    expect(Object.values(buttons).every((on) => on === true)).toBe(true);
  });

  it("save each switch, and the public page gets them", async () => {
    const res = await save({ buttons: { navOrder: false, reelPlay: false, directions: false, orderCardButton: false } });
    expect(res.status).toBe(200);
    expect(res.body.buttons).toMatchObject({
      navOrder: false,
      reelPlay: false,
      directions: false,
      orderCardButton: false,
      // Left out of the save: shown.
      tiffinButton: true,
      bandButton: true,
    });
    const page = await api().get("/api/landing");
    expect(page.body.content.buttons).toMatchObject({ navOrder: false, reelPlay: false, tiffinButton: true });
  });

  it("count anything but false as shown, and keep only the known buttons", async () => {
    const res = await save({ buttons: { navOrder: "no", reelPlay: 0, somethingElse: false } });
    expect(res.status).toBe(200);
    expect(res.body.buttons.navOrder).toBe(true);
    expect(res.body.buttons.reelPlay).toBe(true);
    expect(res.body.buttons.somethingElse).toBeUndefined();
  });

  it("leave the buttons alone when another section is saved", async () => {
    await save({ buttons: { bandButton: false } });
    const { partnership } = await content();
    await save({ partnership: { ...partnership, title: "Hungry?" } });
    expect((await content()).buttons.bandButton).toBe(false);
  });
});
