import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { embedFromCode, embedFromLink } from "../src/utils/mapEmbed";
import { api, bearer, createWorld, loginAdmin } from "./fixtures";

let owner: string;

beforeAll(async () => {
  await createWorld();
  owner = await loginAdmin();
});

afterEach(() => vi.unstubAllGlobals());

const IFRAME =
  '<iframe src="https://www.google.com/maps/embed?pb=!1m18!1m12!1m3!1d3558.9!2d75.80!3d26.91!2m3!1f0!2f0!3f0" width="600" height="450" style="border:0;" allowfullscreen="" loading="lazy"></iframe>';

const saveOutlet = async (outlet: object) => {
  const { outlets } = (await api().get("/api/restaurant/landing-content").set(bearer(owner))).body;
  return api()
    .put("/api/restaurant/landing-content")
    .set(bearer(owner))
    .send({ outlets: { ...outlets, items: [{ city: "Jaipur", area: "C-Scheme", address: "", hours: "", mapUrl: "", ...outlet }] } });
};

describe("reading Google Maps embeds and links", () => {
  it("takes the address out of Google's embed code, or the address alone, and refuses anything else", () => {
    expect(embedFromCode(IFRAME)).toBe("https://www.google.com/maps/embed?pb=!1m18!1m12!1m3!1d3558.9!2d75.80!3d26.91!2m3!1f0!2f0!3f0");
    expect(embedFromCode("https://www.google.com/maps/embed?pb=!1m18")).toBe("https://www.google.com/maps/embed?pb=!1m18");
    expect(embedFromCode('<iframe src="https://evil.example/maps/embed?pb=1"></iframe>')).toBeNull();
    expect(embedFromCode("https://www.google.com/maps/place/Benne+Kaffi")).toBeNull();
    expect(embedFromCode("<script>alert(1)</script>")).toBeNull();
  });

  it("finds the place in a map link: its exact coordinates, a search, the place name, or the map's middle", () => {
    expect(embedFromLink("https://www.google.com/maps/place/Benne+Kaffi/@26.9124,75.7873,17z/data=!3m1!4b1!4m6!3m5!1s0x0:0x1!8m2!3d26.9130!4d75.7880")).toBe(
      "https://maps.google.com/maps?q=26.9130%2C75.7880&z=16&output=embed"
    );
    expect(embedFromLink("https://www.google.com/maps/search/?api=1&query=Benne+Kaffi+Jaipur")).toBe(
      "https://maps.google.com/maps?q=Benne%20Kaffi%20Jaipur&z=16&output=embed"
    );
    expect(embedFromLink("https://www.google.com/maps/place/Benne+Kaffi")).toBe(
      "https://maps.google.com/maps?q=Benne%20Kaffi&z=16&output=embed"
    );
    expect(embedFromLink("https://www.google.co.in/maps/@26.91,75.78,15z")).toBe("https://maps.google.com/maps?q=26.91%2C75.78&z=16&output=embed");
    expect(embedFromLink("https://example.com/maps/place/x")).toBeNull();
  });
});

describe("the map of an outlet", () => {
  it("uses the pasted embed code first and says so", async () => {
    const res = await saveOutlet({ mapEmbed: IFRAME, mapUrl: "https://www.google.com/maps/place/Other", address: "12 MI Road" });
    expect(res.status).toBe(200);
    expect(res.body.outlets.items[0]).toMatchObject({
      mapEmbed: "https://www.google.com/maps/embed?pb=!1m18!1m12!1m3!1d3558.9!2d75.80!3d26.91!2m3!1f0!2f0!3f0",
      mapSource: "embed",
    });
    expect(res.body.outlets.items[0].mapSrc).toContain("/maps/embed?pb=");
    // The public page gets the same map.
    const page = await api().get("/api/landing");
    expect(page.body.content.outlets.items[0].mapSrc).toContain("/maps/embed?pb=");
  });

  it("uses the map link when there is no embed code, and the address when there is neither", async () => {
    const link = await saveOutlet({ mapUrl: "https://www.google.com/maps/search/?api=1&query=Benne+Kaffi", address: "12 MI Road" });
    expect(link.body.outlets.items[0]).toMatchObject({ mapSource: "link", mapSrc: "https://maps.google.com/maps?q=Benne%20Kaffi&z=16&output=embed" });
    const address = await saveOutlet({ address: "12, MI Road\nJaipur" });
    expect(address.body.outlets.items[0].mapSource).toBe("address");
    expect(address.body.outlets.items[0].mapSrc).toContain(encodeURIComponent("12, MI Road Jaipur"));
    const none = await saveOutlet({});
    expect(none.body.outlets.items[0]).toMatchObject({ mapSource: "", mapSrc: "" });
  });

  it("follows a short maps.app.goo.gl link to the full one", async () => {
    const real = globalThis.fetch;
    vi.stubGlobal("fetch", async (input: string | URL, init?: RequestInit) => {
      if (String(input).startsWith("https://maps.app.goo.gl/")) {
        return new Response(null, {
          status: 302,
          headers: { location: "https://www.google.com/maps/place/Benne+Kaffi/data=!4m2!3m1!1s0x0:0x1!3d26.9!4d75.8" },
        });
      }
      return real(input, init);
    });
    const res = await saveOutlet({ mapUrl: "https://maps.app.goo.gl/AbCdEf123" });
    expect(res.body.outlets.items[0]).toMatchObject({ mapSource: "link", mapSrc: "https://maps.google.com/maps?q=26.9%2C75.8&z=16&output=embed" });
  });

  it("refuses an embed code that is not from Google Maps, and saves nothing", async () => {
    const res = await saveOutlet({ mapEmbed: '<iframe src="https://example.com/map"></iframe>' });
    expect(res.status).toBe(400);
    expect(res.body.message).toBe("C-Scheme: paste the embed code from Google Maps (Share, then Embed a map)");
  });
});
