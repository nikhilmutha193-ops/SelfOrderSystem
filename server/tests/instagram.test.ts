import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import GoogleReviewsConfig from "../src/models/GoogleReviewsConfig";
import InstagramConnection from "../src/models/InstagramConnection";
import InstagramFeed from "../src/models/InstagramFeed";
import InstagramReel from "../src/models/InstagramReel";
import LandingContent from "../src/models/LandingContent";
import { parseInstagramUsername } from "../src/modules/instagram/instagram.fetch";
import { deleteObject } from "../src/utils/objectStore";
import { openSecret } from "../src/utils/secretBox";
import { api, bearer, createWorld, loginAdmin, World } from "./fixtures";

let world: World;
let owner: string;

const realFetch = globalThis.fetch;
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
const calls: string[] = [];
const thumbCalls: string[] = [];
let profile: () => Response | Promise<Response> = () => json(404, {});
let feedApi: () => Response | Promise<Response> = () => json(404, {});
/** Instagram's official API (graph.instagram.com); gets the address so a test can answer per path. */
let graph: (url: URL) => Response | Promise<Response> = () => json(404, {});
const graphCalls: URL[] = [];
/** SerpApi (serpapi.com/search.json and account.json). */
let serpApi: (url: URL) => Response | Promise<Response> = () => json(404, {});
const serpCalls: URL[] = [];

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

const thumb = (code: string) => `https://scontent.cdninstagram.com/v/${code}.jpg`;
const clip = (code: string, ts: number, caption = `Reel ${code}`) => ({
  shortcode: code,
  is_video: true,
  product_type: "clips",
  display_url: thumb(code),
  taken_at_timestamp: ts,
  edge_media_to_caption: { edges: [{ node: { text: caption } }] },
});
const photo = (code: string, ts: number) => ({
  shortcode: code,
  is_video: false,
  product_type: "feed",
  display_url: thumb(code),
  taken_at_timestamp: ts,
  edge_media_to_caption: { edges: [] },
});
const page = (nodes: object[], extra: object = {}) =>
  json(200, {
    data: { user: { username: "kaffi", is_private: false, edge_owner_to_timeline_media: { edges: nodes.map((node) => ({ node })) }, ...extra } },
    status: "ok",
  });

beforeAll(async () => {
  vi.stubGlobal("fetch", async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.startsWith("https://www.instagram.com/api/v1/users/web_profile_info/")) {
      calls.push(url);
      return profile();
    }
    if (url.startsWith("https://www.instagram.com/api/v1/feed/user/")) {
      calls.push(url);
      return feedApi();
    }
    if (url.startsWith("https://graph.instagram.com/")) {
      graphCalls.push(new URL(url));
      return graph(new URL(url));
    }
    if (url.startsWith("https://serpapi.com/search.json") || url.startsWith("https://serpapi.com/account.json")) {
      serpCalls.push(new URL(url));
      return serpApi(new URL(url));
    }
    if (/^https:\/\/([^/]*\.(cdninstagram\.com|fbcdn\.net)|serpapi\.com)\//.test(url)) {
      thumbCalls.push(url);
      return new Response(JPEG, { status: 200, headers: { "Content-Type": "image/jpeg" } });
    }
    return realFetch(input, init);
  });
  world = await createWorld();
  owner = await loginAdmin();
});

afterAll(async () => {
  // The thumbnails were written to the test uploads folder.
  for (const reel of await InstagramReel.find({}).lean()) if (reel.imageName) await deleteObject("banner", reel.imageName);
  for (const feed of await InstagramFeed.find({}).lean()) if (feed.profile?.pictureName) await deleteObject("banner", feed.profile.pictureName);
  vi.unstubAllGlobals();
});

/** Removes every saved reel and its thumbnail file. */
async function clearReels() {
  for (const reel of await InstagramReel.find({}).lean()) if (reel.imageName) await deleteObject("banner", reel.imageName);
  await InstagramReel.deleteMany({});
}

beforeEach(async () => {
  for (const feed of await InstagramFeed.find({}).lean()) if (feed.profile?.pictureName) await deleteObject("banner", feed.profile.pictureName);
  calls.length = 0;
  thumbCalls.length = 0;
  profile = () => json(404, {});
  feedApi = () => json(404, {});
  graph = () => json(404, {});
  graphCalls.length = 0;
  serpApi = () => json(404, {});
  serpCalls.length = 0;
  await GoogleReviewsConfig.deleteMany({});
  await InstagramConnection.deleteMany({});
  await clearReels();
  await InstagramFeed.deleteMany({});
  await LandingContent.updateMany({}, { $set: { "reels.items": [] } });
});

const save = (body: object) => api().put("/api/instagram").set(bearer(owner)).send(body);
const fetchNow = () => api().post("/api/instagram/fetch").set(bearer(owner));
const state = async () => (await api().get("/api/instagram").set(bearer(owner))).body;
const landingReels = async () =>
  ((await api().get("/api/landing")).body.content.reels.items as { caption: string; url: string; imageUrl: string }[]);
const turnOn = (maxItems = 6) => save({ enabled: true, pageUrl: "https://www.instagram.com/Bennekaffi/", maxItems });

describe("reading the page link", () => {
  it("finds the username in a link, an address without https, @name or the bare name", () => {
    for (const input of [
      "https://www.instagram.com/Benne.Kaffi/",
      "https://instagram.com/benne.kaffi?igsh=abc",
      "http://m.instagram.com/benne.kaffi/reels/",
      "www.instagram.com/benne.kaffi",
      "instagram.com/benne.kaffi/",
      "@benne.kaffi",
      "benne.kaffi",
    ]) {
      expect(parseInstagramUsername(input), input).toBe("benne.kaffi");
    }
  });

  it("refuses what is not a page: other sites, a post, an explore link, odd names", () => {
    for (const input of [
      "",
      "   ",
      "https://example.com/benne.kaffi",
      "https://www.instagram.com/reel/Cabc123/",
      "https://www.instagram.com/p/Cabc123/",
      "https://www.instagram.com/explore/",
      "https://www.instagram.com/",
      "javascript:alert(1)",
      "not a name!",
      "a".repeat(31),
    ]) {
      expect(parseInstagramUsername(input), input).toBeNull();
    }
  });
});

describe("the fetch settings", () => {
  it("saves the page link as a clean address and starts with the fetch off", async () => {
    expect((await state()).feed).toMatchObject({ enabled: false, pageUrl: "", lastStatus: "never", maxItems: 6 });
    const res = await turnOn(4);
    expect(res.status).toBe(200);
    expect(res.body.feed).toMatchObject({
      enabled: true,
      pageUrl: "https://www.instagram.com/bennekaffi/",
      username: "bennekaffi",
      maxItems: 4,
    });
  });

  it("explains a link that is not an Instagram page, and a switch turned on without one", async () => {
    const bad = await save({ enabled: true, pageUrl: "https://example.com/x", maxItems: 6 });
    expect(bad.status).toBe(400);
    expect(bad.body.message).toContain("not an Instagram page link");
    const none = await save({ enabled: true, pageUrl: "", maxItems: 6 });
    expect(none.status).toBe(400);
    expect(none.body.message).toBe("Enter your Instagram page link, or connect an access token, to turn this on");
    expect((await save({ enabled: false, pageUrl: "", maxItems: 6 })).status).toBe(200);
    expect((await save({ enabled: false, pageUrl: "x.com", maxItems: 20 })).status).toBe(400);
  });

  it("is for logins with the Landing page module, and needs a login", async () => {
    const manager = await loginAdmin("manager", "Manager@123");
    expect((await api().get("/api/instagram").set(bearer(manager))).status).toBe(403);
    expect((await api().put("/api/instagram").set(bearer(manager)).send({ enabled: false })).status).toBe(403);
    expect((await api().post("/api/instagram/fetch").set(bearer(manager))).status).toBe(403);
    expect((await api().get("/api/instagram")).status).toBe(401);
  });

  it("will not fetch before a page link is saved", async () => {
    const res = await fetchNow();
    expect(res.status).toBe(400);
    expect(res.body.message).toBe("Enter your Instagram page link first, or connect an access token");
    expect(calls).toHaveLength(0);
  });
});

describe("fetching the reels", () => {
  it("saves each reel of the page (photos go to the posts) with its own copy of the thumbnail", async () => {
    await turnOn();
    profile = () => page([clip("Aaaaa111", 300, "Fresh dosa"), photo("Pphoto11", 250), clip("Bbbbb222", 200), clip("Ccccc333", 100)]);
    const res = await fetchNow();
    expect(res.status).toBe(200);
    expect(res.body.added).toBe(3);
    expect(res.body.feed).toMatchObject({ lastStatus: "ok", lastError: "" });
    expect(res.body.feed.lastFetchedAt).toBeTruthy();
    expect(res.body.reels.map((r: { caption: string }) => r.caption)).toEqual(["Fresh dosa", "Reel Bbbbb222", "Reel Ccccc333"]);
    expect(res.body.reels[0].permalink).toBe("https://www.instagram.com/reel/Aaaaa111/");
    // The picture is our own copy, not an Instagram link that stops working.
    expect(res.body.reels.every((r: { imageUrl: string }) => r.imageUrl.startsWith("/uploads/"))).toBe(true);
    // The photo is not a reel: it is kept as a post, with its own picture copied too.
    expect(res.body.posts.map((p: { permalink: string }) => p.permalink)).toEqual(["https://www.instagram.com/p/Pphoto11/"]);
    expect(res.body.addedPosts).toBe(1);
    expect(thumbCalls).toHaveLength(4);
    expect(calls[0]).toContain("username=bennekaffi");
  });

  it("puts the newest reels on the landing page after the ones typed in by hand, up to the chosen number", async () => {
    await LandingContent.updateOne(
      { restaurantId: world.restaurantId },
      { $set: { "reels.items": [{ caption: "By hand", url: "https://example.com/r", imageUrl: "" }] } },
      { upsert: true }
    );
    await turnOn(2);
    profile = () => page([clip("Aaaaa111", 300), clip("Bbbbb222", 200), clip("Ccccc333", 100)]);
    await fetchNow();
    const items = await landingReels();
    expect(items.map((i) => i.caption)).toEqual(["By hand", "Reel Aaaaa111", "Reel Bbbbb222"]);
    expect(items[1].url).toBe("https://www.instagram.com/reel/Aaaaa111/");
    expect(items[1].imageUrl).toMatch(/^\/uploads\//);
  });

  it("adds nothing to the landing page while the fetch is off", async () => {
    await turnOn();
    profile = () => page([clip("Aaaaa111", 300)]);
    await fetchNow();
    await save({ enabled: false, pageUrl: "https://www.instagram.com/bennekaffi/", maxItems: 6 });
    expect((await landingReels()).some((i) => i.url.includes("instagram.com/reel"))).toBe(false);
  });

  it("saves a reel once however often it is fetched, keeps what the admin hid, and picks up new ones", async () => {
    await turnOn();
    profile = () => page([clip("Aaaaa111", 300), clip("Bbbbb222", 200)]);
    await fetchNow();
    const first = (await state()).reels as { _id: string; caption: string }[];
    const hide = await api().put(`/api/instagram/reels/${first[0]._id}`).set(bearer(owner)).send({ hidden: true });
    expect(hide.status).toBe(200);
    expect(hide.body.hidden).toBe(true);
    expect((await landingReels()).map((i) => i.caption)).toEqual(["Reel Bbbbb222"]);

    profile = () => page([clip("Zzzzz999", 400), clip("Aaaaa111", 300, "New caption"), clip("Bbbbb222", 200)]);
    const again = await fetchNow();
    expect(again.body.added).toBe(1);
    expect(again.body.reels).toHaveLength(3);
    expect(thumbCalls).toHaveLength(3);
    const reels = again.body.reels as { caption: string; hidden: boolean }[];
    expect(reels.find((r) => r.caption === "New caption")!.hidden).toBe(true);
    expect((await landingReels()).map((i) => i.caption)).toEqual(["Reel Zzzzz999", "Reel Bbbbb222"]);

    await api().put(`/api/instagram/reels/${first[0]._id}`).set(bearer(owner)).send({ hidden: false });
    expect((await landingReels()).map((i) => i.caption)).toEqual(["Reel Zzzzz999", "New caption", "Reel Bbbbb222"]);
    expect((await api().put(`/api/instagram/reels/${first[0]._id}`).set(bearer(owner)).send({ hidden: "no" })).status).toBe(400);
    expect((await api().put("/api/instagram/reels/64b000000000000000000000").set(bearer(owner)).send({ hidden: true })).status).toBe(404);
  });

  it("tries Instagram's second address when the first is refused", async () => {
    await turnOn();
    profile = () => json(401, { message: "login required" });
    feedApi = () =>
      json(200, {
        items: [
          { code: "Ffeed0001", media_type: 2, product_type: "clips", taken_at: 500, caption: { text: "From the feed" }, image_versions2: { candidates: [{ url: thumb("Ffeed0001") }] } },
          { code: "Ffeed0002", media_type: 1, product_type: "feed", taken_at: 400, caption: null, image_versions2: { candidates: [] } },
        ],
      });
    const res = await fetchNow();
    expect(res.body.feed.lastStatus).toBe("ok");
    expect(res.body.reels.map((r: { caption: string }) => r.caption)).toEqual(["From the feed"]);
    expect(calls).toHaveLength(2);
  });

  it("only copies thumbnails from Instagram's own picture servers", async () => {
    await turnOn();
    profile = () =>
      page([{ ...clip("Aaaaa111", 300), display_url: "https://evil.example.com/x.jpg" }, { ...clip("Bbbbb222", 200), display_url: "http://scontent.cdninstagram.com/plain.jpg" }]);
    const res = await fetchNow();
    expect(res.body.feed.lastStatus).toBe("ok");
    expect(res.body.reels).toHaveLength(2);
    expect(res.body.reels.every((r: { imageUrl: string }) => r.imageUrl === "")).toBe(true);
    expect(thumbCalls).toHaveLength(0);
  });

  it("keeps the newest 24 reels and drops older ones with their saved thumbnails", async () => {
    await turnOn(12);
    const batch = (start: number, ts: number) =>
      page(Array.from({ length: 12 }, (_, i) => clip(`B${start}x${String(i).padStart(2, "0")}zz`, ts - i)));
    profile = () => batch(1, 1000);
    await fetchNow();
    const oldest = (await InstagramReel.find({}).lean()).map((r) => r.imageName);
    profile = () => batch(2, 2000);
    await fetchNow();
    profile = () => batch(3, 3000);
    await fetchNow();
    const left = await InstagramReel.find({}).lean();
    expect(left).toHaveLength(24);
    expect(left.some((r) => r.shortcode.startsWith("B1x"))).toBe(false);
    expect(left.some((r) => oldest.includes(r.imageName))).toBe(false);
  });

  it("starts over when the page link is changed to another page", async () => {
    await turnOn();
    profile = () => page([clip("Aaaaa111", 300)]);
    await fetchNow();
    expect((await state()).reels).toHaveLength(1);
    const other = await save({ enabled: true, pageUrl: "https://www.instagram.com/othercafe/", maxItems: 6 });
    expect(other.body.reels).toHaveLength(0);
    expect(other.body.feed).toMatchObject({ username: "othercafe", lastStatus: "never", lastFetchedAt: null });
    // Saving the same page again keeps what is there.
    profile = () => page([clip("Qqqqq777", 100)]);
    await fetchNow();
    await save({ enabled: true, pageUrl: "instagram.com/othercafe", maxItems: 3 });
    expect((await state()).reels).toHaveLength(1);
  });
});

describe("when Instagram does not cooperate", () => {
  async function failWith(make: () => Response | Promise<Response>) {
    await turnOn();
    profile = () => page([clip("Aaaaa111", 300, "Kept reel")]);
    await fetchNow();
    profile = make;
    feedApi = make;
    const res = await fetchNow();
    expect(res.status).toBe(200);
    expect(res.body.feed.lastStatus).toBe("failed");
    // The reels from the last good fetch stay, on the admin page and on the landing page.
    expect(res.body.reels.map((r: { caption: string }) => r.caption)).toEqual(["Kept reel"]);
    expect((await landingReels()).map((i) => i.caption)).toContain("Kept reel");
    return res.body.feed.lastError as string;
  }

  it("says what Instagram answered when it blocks the server (429), points to the token, and keeps the saved reels", async () => {
    const message = await failWith(() => json(429, {}));
    expect(message).toContain("refused the server's request (HTTP 429)");
    expect(message).toContain("Connect an Instagram access token");
  });

  it("says so when Instagram answers with its sign-in page instead of data", async () => {
    expect(await failWith(() => new Response("<html>Log in</html>", { status: 200, headers: { "Content-Type": "text/html" } }))).toContain(
      "sign-in page"
    );
  });

  it("says so when the answer is not in the form expected", async () => {
    expect(await failWith(() => json(200, { hello: "world" }))).toContain("not in the form expected");
  });

  it("says so when the page does not exist", async () => {
    expect(await failWith(() => json(404, {}))).toBe('No Instagram page named "bennekaffi" was found. Check the link.');
  });

  it("does not call a page missing when the first address was refused and only the second said 404", async () => {
    await turnOn();
    profile = () => json(429, {});
    feedApi = () => json(404, {});
    const res = await fetchNow();
    expect(res.body.feed.lastStatus).toBe("failed");
    expect(res.body.feed.lastError).toContain("refused the server's request (HTTP 429)");
    expect(res.body.feed.lastError).not.toContain("No Instagram page");
  });

  it("says so when the page is private", async () => {
    expect(await failWith(() => page([], { is_private: true }))).toContain("is private");
  });

  it("says so when the server cannot reach Instagram at all", async () => {
    expect(
      await failWith(() => {
        throw new Error("getaddrinfo ENOTFOUND");
      })
    ).toContain("Could not reach Instagram");
  });

  it("is not fooled by a page with no videos: it succeeds with no reels", async () => {
    await turnOn();
    profile = () => page([photo("Pphoto11", 10)]);
    const res = await fetchNow();
    expect(res.body.feed.lastStatus).toBe("ok");
    expect(res.body.reels).toHaveLength(0);
  });
});

describe("fetching by itself when the landing page is opened", () => {
  const stale = (hours: number, lastStatus = "ok") =>
    InstagramFeed.updateOne({}, { $set: { lastAttemptAt: new Date(Date.now() - hours * 3_600_000), lastStatus } });
  const attempts = () => calls.length;

  it("fetches in the background when the last attempt is more than 6 hours old, and not before", async () => {
    await turnOn();
    profile = () => page([clip("Aaaaa111", 300)]);
    // Never fetched: the first visit starts a fetch.
    await api().get("/api/landing");
    await vi.waitFor(() => expect(attempts()).toBe(1));
    await vi.waitFor(async () => expect((await state()).reels).toHaveLength(1));

    // Just fetched: nothing more.
    await api().get("/api/landing");
    await new Promise((r) => setTimeout(r, 150));
    expect(attempts()).toBe(1);

    await stale(5);
    await api().get("/api/landing");
    await new Promise((r) => setTimeout(r, 150));
    expect(attempts()).toBe(1);

    await stale(7);
    await api().get("/api/landing");
    await vi.waitFor(() => expect(attempts()).toBe(2));
  });

  it("waits an hour, not 6, before trying again after a failure", async () => {
    await turnOn();
    profile = () => json(429, {});
    feedApi = () => json(429, {});
    await stale(2, "failed");
    await api().get("/api/landing");
    await vi.waitFor(() => expect(attempts()).toBeGreaterThan(0));
    await vi.waitFor(async () => expect((await state()).feed.lastStatus).toBe("failed"));
    const before = attempts();

    await stale(0.5, "failed");
    await api().get("/api/landing");
    await new Promise((r) => setTimeout(r, 150));
    expect(attempts()).toBe(before);

    await stale(1.5, "failed");
    await api().get("/api/landing");
    await vi.waitFor(() => expect(attempts()).toBeGreaterThan(before));
  });

  it("does not make the visitor wait, and does nothing while the fetch is off", async () => {
    await turnOn();
    profile = () => new Promise((resolve) => setTimeout(() => resolve(page([clip("Aaaaa111", 300)])), 400));
    const started = Date.now();
    const res = await api().get("/api/landing");
    expect(res.status).toBe(200);
    expect(Date.now() - started).toBeLessThan(350);
    await vi.waitFor(async () => expect((await state()).reels).toHaveLength(1));

    await clearReels();
    await save({ enabled: false, pageUrl: "https://www.instagram.com/bennekaffi/", maxItems: 6 });
    await stale(30);
    calls.length = 0;
    await api().get("/api/landing");
    await new Promise((r) => setTimeout(r, 150));
    expect(attempts()).toBe(0);
  });
});

describe("connecting an Instagram access token (the reliable way)", () => {
  const TOKEN = "IGAAtoken1234567890abcdefghijklmnopqrstuvwxyz";
  const media = (code: string, ts: string, extra: object = {}) => ({
    id: `id-${code}`,
    caption: `API ${code}`,
    media_type: "VIDEO",
    media_product_type: "REELS",
    media_url: `https://video.cdninstagram.com/v/${code}.mp4`,
    thumbnail_url: thumb(code),
    permalink: `https://www.instagram.com/reel/${code}/`,
    timestamp: ts,
    ...extra,
  });
  /** Answers like Instagram's API for a good token. */
  const goodGraph = (items: object[] = [], who = "bennekaffi") => (url: URL) => {
    if (url.pathname === "/me") return json(200, { username: who, account_type: "BUSINESS", id: "1" });
    if (url.pathname === "/me/media") return json(200, { data: items });
    if (url.pathname === "/refresh_access_token") return json(200, { access_token: "IGAArenewed0987654321zyxwvutsrqponmlkjihgfedcba", token_type: "bearer", expires_in: 5184000 });
    return json(404, {});
  };
  const connect = (token = TOKEN) => api().put("/api/instagram/token").set(bearer(owner)).send({ token });
  const rejected = () => json(400, { error: { message: "Invalid OAuth access token.", type: "OAuthException", code: 190 } });

  it("checks the token with Instagram, saves it sealed, and never shows it again", async () => {
    graph = goodGraph();
    const res = await connect();
    expect(res.status).toBe(200);
    expect(res.body.connection).toMatchObject({ connected: true, username: "bennekaffi", accountType: "BUSINESS" });
    // The page link follows the token's account.
    expect(res.body.feed).toMatchObject({ username: "bennekaffi", pageUrl: "https://www.instagram.com/bennekaffi/" });
    expect(graphCalls[0].searchParams.get("access_token")).toBe(TOKEN);

    const saved = await InstagramConnection.findOne({}).lean();
    expect(saved!.tokenEnc).not.toContain(TOKEN);
    expect(openSecret(saved!.tokenEnc)).toBe(TOKEN);
    expect(JSON.stringify((await api().get("/api/instagram").set(bearer(owner))).body)).not.toContain(TOKEN);
    expect(JSON.stringify(res.body)).not.toContain(TOKEN);
  });

  it("refuses a token Instagram does not accept, and a malformed one, and saves nothing", async () => {
    graph = rejected;
    const bad = await connect();
    expect(bad.status).toBe(400);
    expect(bad.body.message).toContain("rejected the access token");
    expect(await InstagramConnection.countDocuments()).toBe(0);
    expect((await connect("short")).status).toBe(400);
    expect((await connect(`${TOKEN} with spaces`)).status).toBe(400);
    expect((await api().put("/api/instagram/token").set(bearer(owner)).send({})).status).toBe(400);
  });

  it("is for logins with the Landing page module", async () => {
    const manager = await loginAdmin("manager", "Manager@123");
    expect((await api().put("/api/instagram/token").set(bearer(manager)).send({ token: TOKEN })).status).toBe(403);
    expect((await api().delete("/api/instagram/token").set(bearer(manager))).status).toBe(403);
    expect((await api().put("/api/instagram/token").send({ token: TOKEN })).status).toBe(401);
  });

  it("will not take a token for a different account than the page link", async () => {
    await save({ enabled: false, pageUrl: "https://www.instagram.com/othercafe/", maxItems: 6 });
    graph = goodGraph([], "bennekaffi");
    const res = await connect();
    expect(res.status).toBe(400);
    expect(res.body.message).toBe("That token is for @bennekaffi, but the page link is @othercafe. Change the link or use a token for @othercafe.");
    expect(await InstagramConnection.countDocuments()).toBe(0);
  });

  it("keeps the page link in step with the token while it is connected", async () => {
    graph = goodGraph();
    await connect();
    const other = await save({ enabled: true, pageUrl: "https://www.instagram.com/othercafe/", maxItems: 6 });
    expect(other.status).toBe(400);
    expect(other.body.message).toBe("The connected access token is for @bennekaffi. Remove the token to use another page.");
    // The same page, or none at all, is fine: the token says which page it is.
    expect((await save({ enabled: true, pageUrl: "instagram.com/BenneKaffi", maxItems: 4 })).status).toBe(200);
    const blank = await save({ enabled: true, pageUrl: "", maxItems: 4 });
    expect(blank.status).toBe(200);
    expect(blank.body.feed).toMatchObject({ enabled: true, username: "bennekaffi", pageUrl: "https://www.instagram.com/bennekaffi/" });
  });

  it("reads the reels through Instagram's API, not the page, and copies the thumbnails", async () => {
    graph = goodGraph([
      media("Aaaaa111", "2026-12-18T10:00:00+0000"),
      { ...media("Pphoto11", "2026-12-17T10:00:00+0000"), media_type: "IMAGE", media_product_type: "FEED" },
      media("Bbbbb222", "2026-12-16T10:00:00+0000", { media_product_type: "FEED" }),
    ]);
    await connect();
    await save({ enabled: true, pageUrl: "", maxItems: 6 });
    const res = await fetchNow();
    expect(res.body.feed).toMatchObject({ lastStatus: "ok", lastError: "" });
    expect(res.body.added).toBe(2);
    expect(res.body.reels.map((r: { caption: string }) => r.caption)).toEqual(["API Aaaaa111", "API Bbbbb222"]);
    expect(res.body.reels[0].permalink).toBe("https://www.instagram.com/reel/Aaaaa111/");
    expect(res.body.reels[0].postedAt).toBe("2026-12-18T10:00:00.000Z");
    expect(res.body.reels.every((r: { imageUrl: string }) => r.imageUrl.startsWith("/uploads/"))).toBe(true);
    expect(calls).toHaveLength(0);
    expect(graphCalls.some((u) => u.pathname === "/me/media" && u.searchParams.get("access_token") === TOKEN)).toBe(true);
    // And on the landing page.
    expect((await landingReels()).map((i) => i.caption)).toEqual(["API Aaaaa111", "API Bbbbb222"]);
  });

  it("says so when Instagram no longer accepts the token, and keeps the saved reels", async () => {
    graph = goodGraph([media("Aaaaa111", "2026-12-18T10:00:00+0000")]);
    await connect();
    await save({ enabled: true, pageUrl: "", maxItems: 6 });
    await fetchNow();
    graph = rejected;
    const res = await fetchNow();
    expect(res.status).toBe(200);
    expect(res.body.feed.lastStatus).toBe("failed");
    expect(res.body.feed.lastError).toContain("rejected the access token");
    expect(res.body.reels).toHaveLength(1);
    expect(calls).toHaveLength(0);
  });

  it("shows Instagram's own message for other API trouble", async () => {
    graph = goodGraph();
    await connect();
    await save({ enabled: true, pageUrl: "", maxItems: 6 });
    graph = () => json(500, { error: { message: "Service temporarily unavailable", type: "GraphMethodException", code: 2 } });
    const res = await fetchNow();
    expect(res.body.feed.lastError).toBe("Instagram's API answered with an error (HTTP 500): Service temporarily unavailable");
  });

  it("renews a month-old token before reading, and keeps the new one", async () => {
    graph = goodGraph([media("Aaaaa111", "2026-12-18T10:00:00+0000")]);
    await connect();
    await save({ enabled: true, pageUrl: "", maxItems: 6 });
    await InstagramConnection.updateOne({}, { $set: { tokenRefreshedAt: new Date(Date.now() - 40 * 86_400_000) } });
    graphCalls.length = 0;
    const res = await fetchNow();
    expect(res.body.feed.lastStatus).toBe("ok");
    const paths = graphCalls.map((u) => u.pathname);
    // Renewed first; then the reels and the page details, both with the new token.
    expect(paths[0]).toBe("/refresh_access_token");
    expect(paths.slice(1).sort()).toEqual(["/me", "/me/media"]);
    const renewed = "IGAArenewed0987654321zyxwvutsrqponmlkjihgfedcba";
    expect(graphCalls.slice(1).every((u) => u.searchParams.get("access_token") === renewed)).toBe(true);
    const saved = await InstagramConnection.findOne({}).lean();
    expect(openSecret(saved!.tokenEnc)).toBe(renewed);
    expect(Date.now() - saved!.tokenRefreshedAt.getTime()).toBeLessThan(60_000);

    // A fresh token is not renewed again.
    graphCalls.length = 0;
    await fetchNow();
    expect(graphCalls.map((u) => u.pathname).sort()).toEqual(["/me", "/me/media"]);
  });

  it("does not read with a token that cannot be renewed because it is dead", async () => {
    graph = goodGraph([media("Aaaaa111", "2026-12-18T10:00:00+0000")]);
    await connect();
    await save({ enabled: true, pageUrl: "", maxItems: 6 });
    await InstagramConnection.updateOne({}, { $set: { tokenRefreshedAt: new Date(Date.now() - 70 * 86_400_000) } });
    graph = rejected;
    graphCalls.length = 0;
    const res = await fetchNow();
    expect(res.body.feed.lastError).toContain("rejected the access token");
    expect(graphCalls.map((u) => u.pathname)).toEqual(["/refresh_access_token"]);
  });

  it("goes back to reading the page when the token is removed", async () => {
    graph = goodGraph([media("Aaaaa111", "2026-12-18T10:00:00+0000")]);
    await connect();
    await save({ enabled: true, pageUrl: "", maxItems: 6 });
    const removed = await api().delete("/api/instagram/token").set(bearer(owner));
    expect(removed.status).toBe(200);
    expect(removed.body.connection).toMatchObject({ connected: false, username: "" });
    expect(removed.body.feed.username).toBe("bennekaffi");
    profile = () => page([clip("Zzzzz999", 100)]);
    graphCalls.length = 0;
    const res = await fetchNow();
    expect(res.body.feed.lastStatus).toBe("ok");
    expect(calls).toHaveLength(1);
    expect(graphCalls).toHaveLength(0);
  });

  it("is not in a backup", async () => {
    const { describeCollections } = await import("../src/utils/backupService");
    const keys = (await describeCollections(world.restaurantId)).map((c) => c.key);
    expect(keys).toContain("instagramFeed");
    expect(keys).toContain("instagramReels");
    expect(keys.some((k) => /connection|token/i.test(k))).toBe(false);
  });
});

describe("reading the reels through SerpApi", () => {
  const KEY = "serpapikey0123456789abcdef0123456789abcdef";
  const serpPost = (code: string, over: object = {}) => ({
    id: `id-${code}`,
    shortcode: code,
    is_video: true,
    product_type: "clips",
    display_url: thumb(code),
    serpapi_display_url: `https://serpapi.com/images/url/${code}`,
    thumbnail_src: thumb(`${code}-small`),
    media_captions: [`SerpApi ${code}`],
    accessibility_caption: "Video by kaffi on December 18, 2026. May be a cup.",
    ...over,
  });
  const serpPage = (posts: object[], next = "", profileExtra: object = {}) =>
    json(200, {
      search_metadata: { status: "Success" },
      profile_results: { username: "kaffi", is_private: false, has_reels: true, posts, ...profileExtra },
      ...(next && { serpapi_pagination: { next_page_token: next } }),
    });
  const searches = () => serpCalls.filter((u) => u.pathname === "/search.json");
  const saveKey = (key = KEY) => api().put("/api/instagram/serpapi-key").set(bearer(owner)).send({ key });
  const account = () => json(200, { plan_name: "Free Plan" });
  /** Key saved, the page link set, reading through SerpApi on. */
  async function setUp(posts: object[] = [serpPost("Aaaaa111")]) {
    serpApi = (url) => (url.pathname === "/account.json" ? account() : serpPage(posts));
    expect((await saveKey()).status).toBe(200);
    const res = await save({ enabled: true, pageUrl: "https://www.instagram.com/kaffi/", maxItems: 6, useSerpApi: true });
    expect(res.status).toBe(200);
  }

  it("checks the key with SerpApi's account call (no search used), saves it sealed with the Google settings, and never shows it", async () => {
    await GoogleReviewsConfig.create({ restaurantId: world.restaurantId, apiKeyEnc: "", placeId: "ChIJexampleplaceid12345" });
    serpApi = account;
    const res = await saveKey();
    expect(res.status).toBe(200);
    expect(res.body.serpApi).toEqual({ hasKey: true });
    expect(JSON.stringify(res.body)).not.toContain(KEY);
    expect(serpCalls.map((u) => u.pathname)).toEqual(["/account.json"]);
    expect(serpCalls[0].searchParams.get("api_key")).toBe(KEY);

    const saved = await GoogleReviewsConfig.findOne({}).lean();
    expect(saved!.apiKeyEnc).not.toContain(KEY);
    expect(openSecret(saved!.apiKeyEnc)).toBe(KEY);
    expect(saved!.placeId).toBe("ChIJexampleplaceid12345");
    expect(JSON.stringify((await api().get("/api/instagram").set(bearer(owner))).body)).not.toContain(KEY);
  });

  it("refuses a key SerpApi rejects, a malformed one, and one it cannot check", async () => {
    serpApi = () => json(401, { error: "Invalid API key. Your API key should be here: https://serpapi.com/manage-api-key" });
    const rejected = await saveKey();
    expect(rejected.status).toBe(400);
    expect(rejected.body.message).toBe("SerpApi did not accept the API key. Check the key and save it again.");
    expect(await GoogleReviewsConfig.countDocuments()).toBe(0);

    expect((await saveKey("short")).status).toBe(400);
    expect((await saveKey("has spaces in it 0123456789abcdef")).status).toBe(400);

    serpApi = () => {
      throw new TypeError("fetch failed");
    };
    const offline = await saveKey();
    expect(offline.status).toBe(400);
    expect(offline.body.message).toBe("Could not reach SerpApi to check the key. Try again in a moment.");
    expect(await GoogleReviewsConfig.countDocuments()).toBe(0);
  });

  it("needs the Landing page module", async () => {
    const manager = await loginAdmin("manager", "Manager@123");
    expect((await api().put("/api/instagram/serpapi-key").set(bearer(manager)).send({ key: KEY })).status).toBe(403);
    expect((await api().put("/api/instagram/serpapi-key").send({ key: KEY })).status).toBe(401);
  });

  it("cannot be switched on before a key is saved", async () => {
    const res = await save({ enabled: true, pageUrl: "https://www.instagram.com/kaffi/", maxItems: 6, useSerpApi: true });
    expect(res.status).toBe(400);
    expect(res.body.message).toBe("Save your SerpApi key first, then switch on reading through SerpApi");
    serpApi = account;
    await saveKey();
    expect((await save({ enabled: true, pageUrl: "https://www.instagram.com/kaffi/", maxItems: 6, useSerpApi: true })).body.feed.useSerpApi).toBe(true);
    expect((await save({ enabled: true, pageUrl: "https://www.instagram.com/kaffi/", maxItems: 6 })).body.feed.useSerpApi).toBe(false);
  });

  it("reads the reels from SerpApi instead of Instagram's page: reels only, dated from the alt text, pictures copied", async () => {
    await setUp([
      serpPost("Aaaaa111", { accessibility_caption: "Video by kaffi on December 18, 2026. May be a cup." }),
      serpPost("Pphoto11", { is_video: false, product_type: "feed", accessibility_caption: "Photo by kaffi on December 17, 2026." }),
      serpPost("Bbbbb222", { accessibility_caption: "Video by kaffi on December 10, 2026." }),
      serpPost("Tvvvv333", { product_type: "igtv" }),
    ]);
    const res = await fetchNow();
    expect(res.body.feed).toMatchObject({ lastStatus: "ok", lastError: "" });
    expect(res.body.added).toBe(2);
    expect(res.body.reels.map((r: { caption: string }) => r.caption)).toEqual(["SerpApi Aaaaa111", "SerpApi Bbbbb222"]);
    expect(res.body.reels[0].permalink).toBe("https://www.instagram.com/reel/Aaaaa111/");
    expect(res.body.reels[0].postedAt).toBe("2026-12-18T12:00:00.000Z");
    expect(res.body.reels.every((r: { imageUrl: string }) => r.imageUrl.startsWith("/uploads/"))).toBe(true);
    // SerpApi's own copy of each picture is asked for, not Instagram's (saved oldest first, the photo as a post).
    expect(thumbCalls).toEqual([
      "https://serpapi.com/images/url/Pphoto11",
      "https://serpapi.com/images/url/Bbbbb222",
      "https://serpapi.com/images/url/Aaaaa111",
    ]);
    expect(res.body.posts.map((p: { caption: string }) => p.caption)).toEqual(["SerpApi Pphoto11"]);

    expect(calls).toHaveLength(0);
    const [search] = searches();
    expect(search.searchParams.get("engine")).toBe("instagram_profile");
    expect(search.searchParams.get("profile_id")).toBe("kaffi");
    expect(search.searchParams.get("api_key")).toBe(KEY);
    expect((await landingReels()).map((i) => i.caption)).toEqual(["SerpApi Aaaaa111", "SerpApi Bbbbb222"]);
  });

  it("falls back to Instagram's own picture link when SerpApi's copy cannot be had", async () => {
    await setUp([serpPost("Aaaaa111")]);
    const original = globalThis.fetch;
    vi.stubGlobal("fetch", async (input: string | URL, init?: RequestInit) =>
      String(input).startsWith("https://serpapi.com/images/") ? json(404, {}) : original(input, init)
    );
    try {
      const res = await fetchNow();
      expect(res.body.reels[0].imageUrl).toMatch(/^\/uploads\//);
      expect(thumbCalls).toEqual([thumb("Aaaaa111")]);
    } finally {
      vi.stubGlobal("fetch", original);
    }
  });

  it("keeps SerpApi's order for reels with no date, newest first, and lists later ones above earlier ones", async () => {
    const undated = (code: string) => serpPost(code, { accessibility_caption: null });
    await setUp([undated("Newest111"), undated("Middle222"), undated("Oldest333"), undated("Fourth444")]);
    const first = await fetchNow();
    expect(first.body.reels.map((r: { caption: string }) => r.caption)).toEqual([
      "SerpApi Newest111",
      "SerpApi Middle222",
      "SerpApi Oldest333",
      "SerpApi Fourth444",
    ]);
    expect(first.body.reels[0].postedAt).toBeNull();

    serpApi = (url) =>
      url.pathname === "/account.json" ? account() : serpPage([undated("Brandnew5"), undated("Newest111"), undated("Middle222")]);
    const second = await fetchNow();
    expect(second.body.added).toBe(1);
    expect(second.body.reels[0].caption).toBe("SerpApi Brandnew5");
    expect((await landingReels())[0].caption).toBe("SerpApi Brandnew5");
  });

  it("uses the dates only when every reel has one, so dated and undated reels are not mixed up", async () => {
    await setUp([
      serpPost("Aaaaa111", { accessibility_caption: "Video by kaffi on December 18, 2026." }),
      serpPost("Bbbbb222", { accessibility_caption: null }),
      serpPost("Ccccc333", { accessibility_caption: "Video by kaffi on December 10, 2026." }),
    ]);
    const res = await fetchNow();
    expect(res.body.reels.map((r: { caption: string }) => r.caption)).toEqual(["SerpApi Aaaaa111", "SerpApi Bbbbb222", "SerpApi Ccccc333"]);
    expect(res.body.reels.every((r: { postedAt: string | null }) => r.postedAt === null)).toBe(true);
  });

  it("asks for a second page only when the first one had too few reels", async () => {
    await setUp([serpPost("Aaaaa111")]);
    serpApi = (url) => {
      if (url.pathname === "/account.json") return account();
      return url.searchParams.get("next_page_token")
        ? serpPage([serpPost("Bbbbb222", { accessibility_caption: null })])
        : serpPage([serpPost("Aaaaa111")], "token-page-2");
    };
    const res = await fetchNow();
    expect(res.body.reels.map((r: { caption: string }) => r.caption).sort()).toEqual(["SerpApi Aaaaa111", "SerpApi Bbbbb222"]);
    expect(searches().map((u) => u.searchParams.get("next_page_token"))).toEqual([null, "token-page-2"]);

    // Enough on the first page: no second search, whatever the token says.
    serpCalls.length = 0;
    serpApi = (url) =>
      url.pathname === "/account.json"
        ? account()
        : serpPage(["Cccc1111", "Dddd2222", "Eeee3333", "Ffff4444"].map((c) => serpPost(c)), "more-pages");
    await fetchNow();
    expect(searches()).toHaveLength(1);
  });

  it("says why when SerpApi fails, never shows the key, and keeps the reels already saved", async () => {
    await setUp([serpPost("Aaaaa111")]);
    await fetchNow();
    const failWith = async (answer: () => Response | Promise<Response>) => {
      serpApi = answer;
      const res = await fetchNow();
      expect(res.status).toBe(200);
      expect(res.body.feed.lastStatus).toBe("failed");
      expect(res.body.reels).toHaveLength(1);
      expect(JSON.stringify(res.body)).not.toContain(KEY);
      return res.body.feed.lastError as string;
    };
    expect(await failWith(() => json(401, { error: "Invalid API key. Your API key should be here: https://serpapi.com/manage-api-key" }))).toBe(
      "SerpApi did not accept the API key. Check the key and save it again."
    );
    expect(await failWith(() => json(429, { error: "Your account has run out of searches." }))).toBe(
      "SerpApi answered with an error (HTTP 429): Your account has run out of searches."
    );
    expect(await failWith(() => json(200, { error: "Instagram hasn't returned any results for this search." }))).toBe(
      "SerpApi answered with an error: Instagram hasn't returned any results for this search."
    );
    expect(await failWith(() => json(200, { hello: "world" }))).toBe(
      "SerpApi answered, but not in the form expected, so no reels could be read."
    );
    expect(
      await failWith(() => {
        throw new TypeError("fetch failed");
      })
    ).toBe("Could not reach SerpApi. Check the server's internet connection and try again.");
    expect(await failWith(() => serpPage([], "", { is_private: true }))).toContain("page is private");
  });

  it("is used only when no access token is connected, and not when it is switched off", async () => {
    await setUp([serpPost("Aaaaa111")]);
    graph = (url) => {
      if (url.pathname === "/me") return json(200, { username: "kaffi", account_type: "BUSINESS", id: "1" });
      return json(200, { data: [] });
    };
    expect((await api().put("/api/instagram/token").set(bearer(owner)).send({ token: "IGAAtoken1234567890abcdefghijklmnopqrstuvwxyz" })).status).toBe(200);
    serpCalls.length = 0;
    await fetchNow();
    expect(searches()).toHaveLength(0);
    expect(graphCalls.some((u) => u.pathname === "/me/media")).toBe(true);

    await api().delete("/api/instagram/token").set(bearer(owner));
    await save({ enabled: true, pageUrl: "https://www.instagram.com/kaffi/", maxItems: 6, useSerpApi: false });
    profile = () => page([clip("Zzzzz999", 100)]);
    serpCalls.length = 0;
    await fetchNow();
    expect(searches()).toHaveLength(0);
    expect(calls).toHaveLength(1);
  });

  it("waits 12 hours, not 6, between background fetches (each one uses SerpApi searches)", async () => {
    await setUp([serpPost("Aaaaa111")]);
    const stale = (hours: number) =>
      InstagramFeed.updateOne({}, { $set: { lastAttemptAt: new Date(Date.now() - hours * 3_600_000), lastStatus: "ok" } });
    await stale(7);
    await api().get("/api/landing");
    await new Promise((r) => setTimeout(r, 200));
    expect(searches()).toHaveLength(0);

    await stale(13);
    await api().get("/api/landing");
    await vi.waitFor(() => expect(searches()).toHaveLength(1));
  });

  it("is not in a backup, because the key is not", async () => {
    const { describeCollections } = await import("../src/utils/backupService");
    const keys = (await describeCollections(world.restaurantId)).map((c) => c.key);
    expect(keys.some((k) => /serp|google|connection|token/i.test(k))).toBe(false);
  });
});

describe("fetching the photo posts for Latest posts", () => {
  const landingPosts = async () =>
    ((await api().get("/api/landing")).body.instagramPosts as { caption: string; url: string; imageUrl: string }[]);
  const album = (code: string, ts: number) => ({ ...photo(code, ts), product_type: "carousel_container" });
  const pic = (code: string, ts: number, caption = `Post ${code}`) => ({
    ...photo(code, ts),
    edge_media_to_caption: { edges: [{ node: { text: caption } }] },
  });

  it("keeps photos and albums as posts, apart from the reels, with their own copy of the picture", async () => {
    await turnOn();
    profile = () => page([clip("Aaaaa111", 300), pic("Ppppp111", 280, "Fresh idli"), album("Ppppp222", 260), clip("Bbbbb222", 200)]);
    const res = await fetchNow();
    expect(res.body.feed).toMatchObject({ lastStatus: "ok", postsMaxItems: 5 });
    expect(res.body.added).toBe(2);
    expect(res.body.addedPosts).toBe(2);
    expect(res.body.reels.map((r: { caption: string }) => r.caption)).toEqual(["Reel Aaaaa111", "Reel Bbbbb222"]);
    expect(res.body.posts.map((p: { caption: string; permalink: string }) => [p.caption, p.permalink])).toEqual([
      ["Fresh idli", "https://www.instagram.com/p/Ppppp111/"],
      ["", "https://www.instagram.com/p/Ppppp222/"],
    ]);
    expect(res.body.posts.every((p: { imageUrl: string }) => p.imageUrl.startsWith("/uploads/"))).toBe(true);
    // The landing page gets them apart from the reels.
    expect((await landingPosts()).map((p) => p.url)).toEqual([
      "https://www.instagram.com/p/Ppppp111/",
      "https://www.instagram.com/p/Ppppp222/",
    ]);
    expect((await landingReels()).some((r) => r.url.includes("/p/"))).toBe(false);
  });

  it("shows the chosen number of posts, leaves hidden ones out, and none while the fetch is off", async () => {
    const res = await save({ enabled: true, pageUrl: "https://www.instagram.com/bennekaffi/", maxItems: 6, postsMaxItems: 2 });
    expect(res.body.feed.postsMaxItems).toBe(2);
    profile = () => page([pic("Ppppp111", 300), pic("Ppppp222", 200), pic("Ppppp333", 100)]);
    const fetched = await fetchNow();
    expect((await landingPosts()).map((p) => p.caption)).toEqual(["Post Ppppp111", "Post Ppppp222"]);

    const first = fetched.body.posts[0]._id;
    expect((await api().put(`/api/instagram/reels/${first}`).set(bearer(owner)).send({ hidden: true })).status).toBe(200);
    expect((await landingPosts()).map((p) => p.caption)).toEqual(["Post Ppppp222", "Post Ppppp333"]);
    // Hidden stays hidden on the next fetch.
    await fetchNow();
    expect((await state()).posts[0].hidden).toBe(true);

    await save({ enabled: false, pageUrl: "https://www.instagram.com/bennekaffi/", maxItems: 6 });
    expect(await landingPosts()).toEqual([]);
  });

  it("refuses a number of posts out of range", async () => {
    const res = await save({ enabled: false, pageUrl: "", maxItems: 6, postsMaxItems: 13 });
    expect(res.status).toBe(400);
    expect(res.body.message).toBe("Show at most 12 posts");
  });

  it("keeps the newest 24 posts and drops older ones with their pictures, without touching the reels", async () => {
    await turnOn();
    profile = () => page([clip("Rrrrr000", 5000), ...Array.from({ length: 12 }, (_, i) => pic(`Pold${String(i).padStart(4, "0")}`, 100 + i))]);
    await fetchNow();
    profile = () => page(Array.from({ length: 12 }, (_, i) => pic(`Pmid${String(i).padStart(4, "0")}`, 1000 + i)));
    await fetchNow();
    profile = () => page(Array.from({ length: 12 }, (_, i) => pic(`Pnew${String(i).padStart(4, "0")}`, 2000 + i)));
    const res = await fetchNow();
    expect(res.body.posts).toHaveLength(24);
    expect(res.body.posts.some((p: { permalink: string }) => p.permalink.includes("Pold"))).toBe(false);
    expect(res.body.reels).toHaveLength(1);
    expect(await InstagramReel.countDocuments({ kind: "post" })).toBe(24);
  });

  it("reads photos and albums from Instagram's API with the token (an album's media_url is its first picture)", async () => {
    graph = (url: URL) => {
      if (url.pathname === "/me") return json(200, { username: "bennekaffi", account_type: "BUSINESS", id: "1" });
      if (url.pathname === "/me/media") {
        return json(200, {
          data: [
            { id: "1", caption: "A reel", media_type: "VIDEO", media_product_type: "REELS", thumbnail_url: thumb("Rrrrr111"), permalink: "https://www.instagram.com/reel/Rrrrr111/", timestamp: "2026-12-20T10:00:00+0000" },
            { id: "2", caption: "Masala dosa", media_type: "IMAGE", media_product_type: "FEED", media_url: thumb("Ppppp111"), permalink: "https://www.instagram.com/p/Ppppp111/", timestamp: "2026-12-19T10:00:00+0000" },
            { id: "3", caption: "Our week", media_type: "CAROUSEL_ALBUM", media_product_type: "FEED", media_url: thumb("Ppppp222"), permalink: "https://www.instagram.com/p/Ppppp222/", timestamp: "2026-12-18T10:00:00+0000" },
          ],
        });
      }
      return json(404, {});
    };
    expect((await api().put("/api/instagram/token").set(bearer(owner)).send({ token: "IGAAtoken1234567890abcdefghijklmnopqrstuvwxyz" })).status).toBe(200);
    await save({ enabled: true, pageUrl: "", maxItems: 6 });
    const res = await fetchNow();
    expect(res.body.reels.map((r: { caption: string }) => r.caption)).toEqual(["A reel"]);
    expect(res.body.posts.map((p: { caption: string; postedAt: string }) => [p.caption, p.postedAt])).toEqual([
      ["Masala dosa", "2026-12-19T10:00:00.000Z"],
      ["Our week", "2026-12-18T10:00:00.000Z"],
    ]);
    expect(thumbCalls).toContain(thumb("Ppppp111"));
  });

  it("reads them from Instagram's second address too (a photo, and an album by its first picture)", async () => {
    await turnOn();
    profile = () => json(429, {});
    const candidates = (code: string) => ({ candidates: [{ url: thumb(code) }] });
    feedApi = () =>
      json(200, {
        items: [
          { code: "Ppppp111", media_type: 1, product_type: "feed", image_versions2: candidates("Ppppp111"), caption: { text: "Photo" }, taken_at: 300 },
          { code: "Ppppp222", media_type: 8, product_type: "carousel_container", carousel_media: [{ image_versions2: candidates("Ppppp222-1") }], caption: null, taken_at: 200 },
        ],
      });
    const res = await fetchNow();
    expect(res.body.posts.map((p: { permalink: string }) => p.permalink)).toEqual([
      "https://www.instagram.com/p/Ppppp111/",
      "https://www.instagram.com/p/Ppppp222/",
    ]);
    expect(thumbCalls).toContain(thumb("Ppppp222-1"));
  });
});

describe("the Instagram page details (the profile card of the reels section)", () => {
  type Profile = {
    username: string;
    name: string;
    biography: string;
    pictureUrl: string;
    counts: { posts: number | null; followers: number | null; following: number | null } | null;
  } | null;
  const landingProfile = async () => (await api().get("/api/landing")).body.instagramProfile as Profile;
  const saveProfile = (body: object) => api().put("/api/instagram/profile").set(bearer(owner)).send(body);
  const details = {
    full_name: "Benne Kaffi",
    biography: "Bengaluru style dosa and filter kaffi in Jaipur",
    profile_pic_url: thumb("profile-pic"),
    edge_followed_by: { count: 3120 },
    edge_follow: { count: 180 },
  };
  const withDetails = (nodes: object[]) =>
    json(200, {
      data: { user: { username: "kaffi", is_private: false, ...details, edge_owner_to_timeline_media: { count: 245, edges: nodes.map((node) => ({ node })) } } },
      status: "ok",
    });

  it("reads the name, bio, counts and picture from the page, copies the picture, and the landing page gets them", async () => {
    await turnOn();
    profile = () => withDetails([clip("Aaaaa111", 300)]);
    const res = await fetchNow();
    expect(res.body.feed.profile).toMatchObject({ name: "Benne Kaffi", posts: 245, followers: 3120, following: 180 });
    expect(res.body.feed.profile.pictureUrl).toMatch(/^\/uploads\//);
    expect(thumbCalls).toContain(thumb("profile-pic"));
    expect(await landingProfile()).toEqual({
      username: "bennekaffi",
      pageUrl: "https://www.instagram.com/bennekaffi/",
      name: "Benne Kaffi",
      biography: "Bengaluru style dosa and filter kaffi in Jaipur",
      pictureUrl: res.body.feed.profile.pictureUrl,
      counts: { posts: 245, followers: 3120, following: 180 },
    });
  });

  it("uses what the owner typed in place of the fetched details, and hides the counts or the bio when switched off", async () => {
    await turnOn();
    profile = () => withDetails([]);
    await fetchNow();
    const res = await saveProfile({ name: "Benne Kaffi Jaipur", biography: "", posts: null, followers: 5000, following: null, showCounts: true, showBio: true });
    expect(res.status).toBe(200);
    expect(res.body.feed.profileOverride).toMatchObject({ name: "Benne Kaffi Jaipur", followers: 5000 });
    expect(await landingProfile()).toMatchObject({
      name: "Benne Kaffi Jaipur",
      biography: "Bengaluru style dosa and filter kaffi in Jaipur",
      counts: { posts: 245, followers: 5000, following: 180 },
    });
    await saveProfile({ name: "", biography: "", posts: null, followers: null, following: null, showCounts: false, showBio: false });
    expect(await landingProfile()).toMatchObject({ name: "Benne Kaffi", biography: "", counts: null });
  });

  it("shows typed details even while fetching is off, and nothing when there is no page and nothing typed", async () => {
    expect(await landingProfile()).toBeNull();
    await save({ enabled: false, pageUrl: "https://www.instagram.com/bennekaffi/", maxItems: 6 });
    await saveProfile({ name: "Benne Kaffi", biography: "Dosa and kaffi", posts: 12, followers: 900, following: 40 });
    expect(await landingProfile()).toMatchObject({
      username: "bennekaffi",
      name: "Benne Kaffi",
      biography: "Dosa and kaffi",
      pictureUrl: "",
      counts: { posts: 12, followers: 900, following: 40 },
    });
  });

  it("refuses counts that are not whole numbers from 0, and long words", async () => {
    const negative = await saveProfile({ followers: -1 });
    expect(negative.status).toBe(400);
    expect(negative.body.message).toBe("The number of followers cannot be below 0");
    expect((await saveProfile({ posts: 1.5 })).body.message).toBe("The number of posts must be a whole number");
    expect((await saveProfile({ biography: "x".repeat(401) })).body.message).toBe("Keep the bio to 400 characters");
    const manager = await loginAdmin("manager", "Manager@123");
    expect((await api().put("/api/instagram/profile").set(bearer(manager)).send({})).status).toBe(403);
  });

  it("reads them through Instagram's API with the token, and through SerpApi", async () => {
    graph = (url: URL) => {
      if (url.pathname === "/me" && (url.searchParams.get("fields") ?? "").includes("biography")) {
        return json(200, {
          username: "bennekaffi",
          name: "Benne Kaffi",
          biography: "From the API",
          media_count: 77,
          followers_count: 4321,
          follows_count: 12,
          profile_picture_url: thumb("api-pic"),
        });
      }
      if (url.pathname === "/me") return json(200, { username: "bennekaffi", account_type: "BUSINESS", id: "1" });
      if (url.pathname === "/me/media") return json(200, { data: [] });
      return json(404, {});
    };
    expect((await api().put("/api/instagram/token").set(bearer(owner)).send({ token: "IGAAtoken1234567890abcdefghijklmnopqrstuvwxyz" })).status).toBe(200);
    await save({ enabled: true, pageUrl: "", maxItems: 6 });
    const viaApi = await fetchNow();
    expect(viaApi.body.feed.profile).toMatchObject({ biography: "From the API", posts: 77, followers: 4321, following: 12 });
    expect(thumbCalls).toContain(thumb("api-pic"));
    await api().delete("/api/instagram/token").set(bearer(owner));

    const KEY = "serpapikey0123456789abcdef0123456789abcdef";
    serpApi = (url) =>
      url.pathname === "/account.json"
        ? json(200, { plan_name: "Free Plan" })
        : json(200, {
            profile_results: {
              username: "bennekaffi",
              full_name: "Benne Kaffi",
              biography: "From SerpApi",
              followers: "5,600",
              following: 90,
              posts_count: 300,
              is_private: false,
              profile_pic_url: thumb("serp-pic"),
              posts: [],
            },
          });
    await api().put("/api/instagram/serpapi-key").set(bearer(owner)).send({ key: KEY });
    await save({ enabled: true, pageUrl: "https://www.instagram.com/bennekaffi/", maxItems: 6, useSerpApi: true });
    const viaSerp = await fetchNow();
    expect(viaSerp.body.feed.profile).toMatchObject({ biography: "From SerpApi", posts: 300, followers: 5600, following: 90 });
  });

  it("a fetch that finds no details keeps the details from before", async () => {
    await turnOn();
    profile = () => withDetails([]);
    await fetchNow();
    profile = () => json(429, {});
    feedApi = () => json(200, { items: [] });
    const res = await fetchNow();
    expect(res.body.feed.profile).toMatchObject({ name: "Benne Kaffi", followers: 3120 });
  });
});
