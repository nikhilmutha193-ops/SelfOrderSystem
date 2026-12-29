import { beforeAll, describe, expect, it } from "vitest";

import { api, bearer, createWorld, loginAdmin } from "./fixtures";

let owner: string;

beforeAll(async () => {
  await createWorld();
  owner = await loginAdmin();
});

const content = async () => (await api().get("/api/restaurant/landing-content").set(bearer(owner))).body;
const saveOutlet = async (outlet: object) => {
  const { outlets } = await content();
  return api()
    .put("/api/restaurant/landing-content")
    .set(bearer(owner))
    .send({ outlets: { ...outlets, items: [{ city: "Jaipur", area: "C-Scheme", address: "12 MI Road", hours: "", mapUrl: "", ...outlet }] } });
};

describe("opening hours of an outlet", () => {
  it("saves everyday hours, different weekend hours and closed days, and the public page gets them with the timezone", async () => {
    const res = await saveOutlet({
      daysLabel: " Tuesday to Sunday ",
      openTime: "14:00",
      closeTime: "21:30",
      weekendDifferent: true,
      weekendOpenTime: "11:00",
      weekendCloseTime: "01:00",
      closedDays: [1, 1, 9],
    });
    expect(res.status).toBe(200);
    expect(res.body.outlets.items[0]).toMatchObject({
      daysLabel: "Tuesday to Sunday",
      openTime: "14:00",
      closeTime: "21:30",
      weekendDifferent: true,
      weekendOpenTime: "11:00",
      weekendCloseTime: "01:00",
      closedDays: [1],
    });
    const page = await api().get("/api/landing");
    expect(page.body.content.outlets.items[0].weekendCloseTime).toBe("01:00");
    expect(page.body.restaurant.timezone).toBe("Asia/Kolkata");
  });

  it("drops the weekend times when they are the same as every day", async () => {
    const res = await saveOutlet({ openTime: "09:00", closeTime: "22:00", weekendDifferent: false, weekendOpenTime: "10:00", weekendCloseTime: "23:00" });
    expect(res.status).toBe(200);
    expect(res.body.outlets.items[0]).toMatchObject({ weekendOpenTime: "", weekendCloseTime: "" });
  });

  it("keeps an outlet with only the old free-text hours as it was", async () => {
    const res = await saveOutlet({ hours: "Everyday 2 pm to 9:30 pm" });
    expect(res.status).toBe(200);
    expect(res.body.outlets.items[0]).toMatchObject({ hours: "Everyday 2 pm to 9:30 pm", openTime: "", closeTime: "" });
  });

  it("refuses times that are not HH:mm, one time without the other, equal times and closing every day", async () => {
    const cases: [object, string][] = [
      [{ openTime: "2 pm", closeTime: "21:30" }, "C-Scheme: the hours must be a time like 09:30"],
      [{ openTime: "14:00", closeTime: "" }, "C-Scheme: set both the opening and the closing time"],
      [{ openTime: "14:00", closeTime: "14:00" }, "C-Scheme: the opening and closing times are the same"],
      [{ openTime: "14:00", closeTime: "21:00", weekendDifferent: true }, "C-Scheme: set both the opening and the closing time for the weekend"],
      [{ weekendDifferent: true, weekendOpenTime: "10:00", weekendCloseTime: "20:00" }, "C-Scheme: set the everyday hours before different weekend hours"],
      [{ openTime: "14:00", closeTime: "21:00", closedDays: [0, 1, 2, 3, 4, 5, 6] }, "C-Scheme: an outlet cannot be closed every day"],
    ];
    for (const [outlet, message] of cases) {
      const res = await saveOutlet(outlet);
      expect(res.status, message).toBe(400);
      expect(res.body.message).toBe(message);
    }
  });
});
