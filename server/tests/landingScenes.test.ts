import { beforeAll, describe, expect, it } from "vitest";

import { api, bearer, createWorld, loginAdmin } from "./fixtures";

let owner: string;

beforeAll(async () => {
  await createWorld();
  owner = await loginAdmin();
});

const content = async () => (await api().get("/api/restaurant/landing-content").set(bearer(owner))).body;
const save = (body: object) => api().put("/api/restaurant/landing-content").set(bearer(owner)).send(body);

describe("the drawn scenes of the landing page", () => {
  it("start switched on with the design's words", async () => {
    const { scenes } = await content();
    expect(scenes.jaipur).toMatchObject({ enabled: true, title: "Bengaluru taste in the Pink City" });
    expect(scenes.jaipur.places.map((p: { title: string }) => p.title)).toEqual([
      "Hawa Mahal",
      "Govind Dev Ji Temple",
      "Jawahar Circle",
    ]);
    expect(scenes.tiffin).toMatchObject({ enabled: true, title: "Tiffin on the table", buttonLabel: "Choose your plates" });
    expect(scenes.kaffi.steps).toEqual([
      { title: "Drip", text: "Dark decoction" },
      { title: "Mix", text: "Hot milk, sugar" },
      { title: "Pull", text: "Pour until frothy" },
    ]);
    // The public page gets them too.
    expect((await api().get("/api/landing")).body.content.scenes.kaffi.title).toBe("Slow drip, long pour");
  });

  it("are saved with their switches and words, empty pairs dropped", async () => {
    const res = await save({
      scenes: {
        jaipur: { enabled: false, title: "  From Bengaluru to Jaipur ", text: "Come in.", places: [{ title: "Hawa Mahal", text: "" }, { title: "", text: "" }] },
        tiffin: { enabled: true, title: "Tiffin", text: "Share it.", buttonLabel: "Order" },
        kaffi: { enabled: false, title: "Kaffi", text: "", steps: [] },
      },
    });
    expect(res.status).toBe(200);
    expect(res.body.scenes.jaipur).toMatchObject({ enabled: false, title: "From Bengaluru to Jaipur" });
    expect(res.body.scenes.jaipur.places).toEqual([{ title: "Hawa Mahal", text: "" }]);
    expect(res.body.scenes.kaffi).toMatchObject({ enabled: false, steps: [] });
    // Saving another section leaves them as they are.
    await save({ partnership: { enabled: true, title: "Hungry?", text: "", ctaLabel: "", ctaUrl: "" } });
    expect((await content()).scenes.tiffin.buttonLabel).toBe("Order");
  });

  it("refuses words that are too long and more than three places", async () => {
    const long = await save({ scenes: { tiffin: { title: "x".repeat(81) } } });
    expect(long.status).toBe(400);
    expect(long.body.message).toBe("The tiffin section's title must be 80 characters or fewer");
    const many = await save({
      scenes: { kaffi: { steps: [1, 2, 3, 4].map((n) => ({ title: `Step ${n}`, text: "" })) } },
    });
    expect(many.status).toBe(400);
    expect(many.body.message).toBe("Steps: up to 3");
    expect((await content()).scenes.tiffin.title).toBe("Tiffin");
  });
});
