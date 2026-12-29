import fs from "fs";
import path from "path";
import { PNG } from "pngjs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import Restaurant from "../src/models/Restaurant";
import { publicKeyFromUrl, storageBase, UPLOADS_DIR } from "../src/utils/objectStore";
import { loadLogo } from "../src/utils/pdf";
import { api, bearer, counterOrder, createWorld, loginAdmin, World } from "./fixtures";

let world: World;
let owner: string;
const dir = () => path.join(UPLOADS_DIR, storageBase(), "Logo");
const written: string[] = [];

function save(name: string, body: Buffer): string {
  fs.mkdirSync(dir(), { recursive: true });
  const full = path.join(dir(), name);
  fs.writeFileSync(full, body);
  written.push(full);
  return `/uploads/${[storageBase(), "Logo", name].filter(Boolean).join("/")}`;
}

function png(): Buffer {
  const image = new PNG({ width: 40, height: 40 });
  image.data.fill(120);
  return PNG.sync.write(image);
}

const images = (pdf: Buffer) => (pdf.toString("latin1").match(/\/Subtype\s*\/Image/g) ?? []).length;
const binary = (res: { on: (e: string, cb: (c: Buffer) => void) => void }, cb: (err: null, body: Buffer) => void) => {
  const chunks: Buffer[] = [];
  res.on("data", (c: Buffer) => chunks.push(c));
  res.on("end", () => cb(null, Buffer.concat(chunks)));
};

async function invoicePdf(): Promise<Buffer> {
  const orderId = await counterOrder(owner, [{ foodItemId: world.food.dosa, quantity: 1 }]);
  expect((await api().post(`/api/orders/${orderId}/bill`).set(bearer(owner)).send({})).status).toBe(200);
  const res = await api().get(`/api/orders/${orderId}/invoice/pdf`).set(bearer(owner)).buffer(true).parse(binary);
  expect(res.status).toBe(200);
  return res.body as Buffer;
}

const setLogo = (logoUrl: string) =>
  Restaurant.updateOne(
    { _id: world.restaurantId },
    { $set: { logoUrl, "invoiceSettings.showLogo": true, "invoiceSettings.paperSize": "thermal80" } }
  );
const status = async () => (await api().get("/api/restaurant/logo-status").set(bearer(owner))).body;

beforeAll(async () => {
  world = await createWorld();
  owner = await loginAdmin();
});

afterAll(() => {
  for (const file of written) fs.rmSync(file, { force: true });
});

describe("the logo on printed invoices", () => {
  it("reads our own logo from storage and prints it on the invoice PDF", async () => {
    await setLogo(save("logo.png", png()));
    expect(await status()).toEqual({ hasLogo: true, ok: true, problem: null });
    expect(images(await invoicePdf())).toBeGreaterThan(0);
  });

  it("is left off with no logo set, and the status says there is none", async () => {
    await setLogo("");
    expect(await status()).toMatchObject({ hasLogo: false });
    expect(images(await invoicePdf())).toBe(0);
  });

  it("says why when the file is missing from storage", async () => {
    await setLogo(`/uploads/${storageBase()}/Logo/gone.png`);
    const res = await status();
    expect(res).toMatchObject({ hasLogo: true, ok: false });
    expect(res.problem).toContain("missing from storage");
    expect(images(await invoicePdf())).toBe(0);
  });

  it("says a WebP picture can't be printed, instead of failing silently", async () => {
    const webp = Buffer.concat([Buffer.from("RIFF"), Buffer.alloc(4), Buffer.from("WEBPVP8 "), Buffer.alloc(32)]);
    await setLogo(save("logo.webp", webp));
    const res = await status();
    expect(res.ok).toBe(false);
    expect(res.problem).toContain("WEBP picture that printers can't use");
    expect((await loadLogo(`/uploads/${storageBase()}/Logo/logo.webp`)).buffer).toBeNull();
  });

  it("only treats our own upload links as storage keys", () => {
    expect(publicKeyFromUrl("/uploads/key/Logo/a%20b.png?v=2")).toBe("key/Logo/a b.png");
    expect(publicKeyFromUrl("/uploads/../secret.png")).toBeNull();
    expect(publicKeyFromUrl("https://example.com/logo.png")).toBeNull();
  });
});
