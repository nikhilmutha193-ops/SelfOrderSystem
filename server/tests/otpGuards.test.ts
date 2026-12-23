import { afterEach, beforeAll, describe, expect, it } from "vitest";

import AuditLog from "../src/models/AuditLog";
import { resetOtpGuards } from "../src/utils/otp";
import { api, bearer, createWorld, loginAdmin, type World } from "./fixtures";

let world: World;
let owner: string;
const REDIRECT = "https://mcp.example.com/callback";

beforeAll(async () => {
  world = await createWorld();
  owner = await loginAdmin();
  process.env.OAUTH_ALLOWED_REDIRECT_URIS = REDIRECT;
});

afterEach(() => resetOtpGuards());

// Every request comes from its own address so only the code guards (not the sign-in rate limiter) are under test.
let n = 0;
const from = () => `10.9.${Math.floor(++n / 250)}.${n % 250}`;
const signIn = (username: string, password: string, area = "admin") =>
  api().post("/api/auth/admin/login").set("X-Forwarded-For", from()).send({ username, password, area });
const secondStep = (challenge: string, code: string) =>
  api().post("/api/auth/admin/otp").set("X-Forwarded-For", from()).send({ challenge, code });
const codeLogin = (code: string, area = "cashier") =>
  api().post("/api/auth/otp/login").set("X-Forwarded-For", from()).send({ code, area });

async function makeAdmin(username: string, extra: object = {}) {
  const made = await api()
    .post("/api/admins")
    .set(bearer(owner))
    .send({ username, password: "Passw0rd!1", ...extra });
  expect(made.status).toBe(201);
  return made.body.id as string;
}
const allow = (id: string) => api().put(`/api/otp/users/admin/${id}/enabled`).set(bearer(owner)).send({ enabled: true, mobile: "9876543210" });
const issue = async (id: string) =>
  (await api().post(`/api/otp/users/admin/${id}/codes`).set(bearer(owner)).send({})).body.codes[0].code as string;

const authorize = (body: Record<string, string>) =>
  api()
    .post("/api/oauth/authorize")
    .set("X-Forwarded-For", from())
    .type("form")
    .send({
      client_id: "mcp-host",
      redirect_uri: REDIRECT,
      code_challenge: "x".repeat(43),
      code_challenge_method: "S256",
      state: "s1",
      scope: "",
      ...body,
    });

describe("the connection page cannot be a way round the second step", () => {
  it("lets a login without codes connect with the password alone", async () => {
    await makeAdmin("oauthplain");
    const res = await authorize({ username: "oauthplain", password: "Passw0rd!1" });
    expect(res.status).toBe(302);
    expect(res.headers.location).toContain("code=");
  });

  it("asks a login that has codes for one, and uses it up", async () => {
    const id = await makeAdmin("oauthtwo");
    await allow(id);
    const code = await issue(id);

    const none = await authorize({ username: "oauthtwo", password: "Passw0rd!1" });
    // The login has a number, so the page tries to text a code first (no SMS key in tests: it could not be sent).
    expect(none.status).toBe(401);
    expect(none.text).toContain("could not be sent");
    expect(none.headers.location).toBeUndefined();

    const wrong = await authorize({ username: "oauthtwo", password: "Passw0rd!1", otp: "AAAAAA" });
    expect(wrong.status).toBe(401);

    const ok = await authorize({ username: "oauthtwo", password: "Passw0rd!1", otp: code.toLowerCase() });
    expect(ok.status).toBe(302);
    expect(ok.headers.location).toContain("code=");

    const again = await authorize({ username: "oauthtwo", password: "Passw0rd!1", otp: code });
    expect(again.status).toBe(401);

    const entry = await AuditLog.findOne({ restaurantId: world.restaurantId, action: "auth.otp.twostep" });
    expect(entry?.summary).toContain("oauthtwo");
    expect(entry?.summary).toContain("issued by owner");
  });
});

describe("guessing codes", () => {
  it("stops the second step of one account after 10 wrong codes in a row, even for the right code", async () => {
    const id = await makeAdmin("guess1");
    await allow(id);
    const code = await issue(id);
    for (let round = 0; round < 2; round++) {
      const step = await signIn("guess1", "Passw0rd!1");
      for (let i = 0; i < 5; i++) expect((await secondStep(step.body.challenge, "AAAAAA")).status).toBe(401);
    }
    const step = await signIn("guess1", "Passw0rd!1");
    const locked = await secondStep(step.body.challenge, code);
    expect(locked.status).toBe(429);
    expect(locked.body.message).toContain("Too many wrong codes");
    // The connection page is held back for that account too.
    expect((await authorize({ username: "guess1", password: "Passw0rd!1", otp: code })).status).toBeGreaterThanOrEqual(400);

    resetOtpGuards();
    const fresh = await signIn("guess1", "Passw0rd!1");
    expect((await secondStep(fresh.body.challenge, code)).status).toBe(200);
  });

  it("stops the code-only sign-in for the restaurant after 30 wrong codes, from any address", async () => {
    const id = await makeAdmin("guess2", { loginArea: "cashier", permissions: { pos: "edit" } });
    await allow(id);
    const code = await issue(id);
    for (let i = 0; i < 30; i++) expect((await codeLogin("ZZZZZZ")).status).toBe(401);
    const locked = await codeLogin(code);
    expect(locked.status).toBe(429);
    // The password still works while code sign-in is held.
    expect((await signIn("guess2", "Passw0rd!1", "cashier")).status).toBe(200);

    resetOtpGuards();
    expect((await codeLogin(code)).status).toBe(200);
  });
});
