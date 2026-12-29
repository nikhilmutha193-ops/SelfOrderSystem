import { beforeAll, describe, expect, it } from "vitest";

import { api, bearer, createWorld, loginAdmin } from "./fixtures";

let owner: string;

beforeAll(async () => {
  await createWorld();
  owner = await loginAdmin();
});

const content = async () => (await api().get("/api/restaurant/landing-content").set(bearer(owner))).body;
const save = (body: object) => api().put("/api/restaurant/landing-content").set(bearer(owner)).send(body);

describe("the landing page footer in the admin", () => {
  it("starts with every column shown, standard headings and no extra lines", async () => {
    const { footer } = await content();
    expect(footer).toMatchObject({
      showLogo: true,
      explore: { show: true, title: "" },
      contact: { show: true, title: "" },
      social: { show: true, title: "" },
      order: { show: true, title: "" },
      info: { show: true, title: "", lines: [] },
      copyright: "",
      fssai: "",
      gstin: "",
    });
  });

  it("saves the columns, Good to know lines, the copyright, FSSAI and GSTIN, and the public page gets them", async () => {
    const { footer } = await content();
    const res = await save({
      footer: {
        ...footer,
        showLogo: false,
        explore: { show: true, title: " Explore " },
        social: { show: false, title: "" },
        info: {
          show: true,
          title: "Good to know",
          lines: [
            { label: "Service", value: "Dine-in, takeaway" },
            { label: "", value: "" },
            { label: "Payment", value: "UPI, cards, cash" },
          ],
        },
        copyright: "© Benne Kaffi, Jaipur",
        fssai: "12345678901234",
        gstin: "08abcde1234f1z5",
      },
    });
    expect(res.status).toBe(200);
    expect(res.body.footer).toMatchObject({
      showLogo: false,
      explore: { show: true, title: "Explore" },
      social: { show: false },
      copyright: "© Benne Kaffi, Jaipur",
      gstin: "08ABCDE1234F1Z5",
    });
    // The empty line is dropped.
    expect(res.body.footer.info.lines).toEqual([
      { label: "Service", value: "Dine-in, takeaway" },
      { label: "Payment", value: "UPI, cards, cash" },
    ]);
    const page = await api().get("/api/landing");
    expect(page.body.content.footer.fssai).toBe("12345678901234");
  });

  it("refuses a wrong GSTIN, too many lines and long words, and changes nothing", async () => {
    const { footer } = await content();
    const bad = await save({ footer: { ...footer, gstin: "ABC" } });
    expect(bad.status).toBe(400);
    expect(bad.body.message).toBe("A GSTIN has 15 letters and digits, starting with the 2-digit state code");
    const many = await save({
      footer: { ...footer, info: { ...footer.info, lines: Array.from({ length: 7 }, (_, i) => ({ label: `L${i}`, value: "x" })) } },
    });
    expect(many.status).toBe(400);
    expect(many.body.message).toBe("Good to know can have up to 6 lines");
    const long = await save({ footer: { ...footer, explore: { show: true, title: "x".repeat(31) } } });
    expect(long.status).toBe(400);
    expect(long.body.message).toBe("A footer heading must be 30 characters or fewer");
    expect((await content()).footer.gstin).toBe("08ABCDE1234F1Z5");
  });
});

describe("hiding a What We Serve dish", () => {
  it("keeps the hidden switch of each dish, saved in the admin's order", async () => {
    const { serve } = await content();
    const res = await save({
      serve: {
        ...serve,
        items: [
          { title: "Benne dosa", text: "Crisp", imageUrl: "", hidden: false },
          { title: "Milo", text: "Malt", imageUrl: "", hidden: true },
        ],
      },
    });
    expect(res.status).toBe(200);
    expect(res.body.serve.items.map((i: { title: string; hidden: boolean }) => [i.title, i.hidden])).toEqual([
      ["Benne dosa", false],
      ["Milo", true],
    ]);
    // The public page gets the switch too; the page itself leaves the hidden dish out.
    const page = await api().get("/api/landing");
    expect(page.body.content.serve.items[1].hidden).toBe(true);
  });

  it("treats a dish saved before the switch existed as shown", async () => {
    const { serve } = await content();
    const res = await save({ serve: { ...serve, items: [{ title: "Vada", text: "Crunchy", imageUrl: "" }] } });
    expect(res.body.serve.items[0].hidden).toBe(false);
  });

  it("keeps the Order column's own switch and heading, apart from the social links", async () => {
    const { footer } = await content();
    const res = await save({ footer: { ...footer, social: { show: true, title: "" }, order: { show: false, title: " Order online " } } });
    expect(res.status).toBe(200);
    expect(res.body.footer.order).toEqual({ show: false, title: "Order online" });
    expect(res.body.footer.social.show).toBe(true);
    const page = await api().get("/api/landing");
    expect(page.body.content.footer.order).toEqual({ show: false, title: "Order online" });
    const long = await save({ footer: { ...res.body.footer, order: { show: true, title: "x".repeat(31) } } });
    expect(long.status).toBe(400);
  });
});
