import { RequestContext } from "../../core/context";
import { IInstagramConnection } from "../../models/InstagramConnection";
import { IInstagramFeed } from "../../models/InstagramFeed";
import { IInstagramReel } from "../../models/InstagramReel";
import { writeAudit } from "../../utils/audit";
import { HttpError } from "../../utils/httpError";
import { deleteObject, putObject } from "../../utils/objectStore";
import { saveSerpApiKey as storeSerpApiKey, serpApiKeyFor } from "../../utils/reviewSync";
import { openSecret, sealSecret } from "../../utils/secretBox";
import { checkToken, fetchApiProfile, fetchApiReels, renewToken } from "./instagram.api";
import {
  downloadThumbnail,
  FetchedProfile,
  FetchedReel,
  FetchResult,
  fetchPageReels,
  instagramPageUrl,
  InstagramFetchError,
} from "./instagram.fetch";
import { InstagramRepository } from "./instagram.repository";
import { checkSerpApiKey, fetchSerpApiReels } from "./instagram.serpapi";
import { ProfileInput, UpdateFeedInput } from "./instagram.schema";

/** Reels (and, apart, posts) kept in the list; older ones (and their saved pictures) are dropped after each fetch. */
const KEEP = 24;
const REFRESH_AFTER_OK_MS = 6 * 60 * 60 * 1000;
/** Every SerpApi fetch uses one or two of the plan's monthly searches (shared with Google reviews), so it waits longer. */
const REFRESH_AFTER_OK_SERPAPI_MS = 12 * 60 * 60 * 1000;
/** A fetch that failed is tried again only after this long, so a page that blocks us is not asked every visit. */
const REFRESH_AFTER_FAILED_MS = 60 * 60 * 1000;
/** A token lasts 60 days; it is renewed once it is a month old. */
const TOKEN_RENEW_AFTER_MS = 30 * 24 * 60 * 60 * 1000;

const running = new Set<string>();

const feedView = (feed: Partial<IInstagramFeed> | null) => ({
  enabled: feed?.enabled ?? false,
  pageUrl: feed?.pageUrl ?? "",
  username: feed?.username ?? "",
  maxItems: feed?.maxItems ?? 6,
  postsMaxItems: feed?.postsMaxItems ?? 5,
  useSerpApi: feed?.useSerpApi ?? false,
  lastAttemptAt: feed?.lastAttemptAt ?? null,
  lastFetchedAt: feed?.lastFetchedAt ?? null,
  lastStatus: feed?.lastStatus ?? "never",
  lastError: feed?.lastError ?? "",
  // The page's details: what was fetched, what the owner typed in its place, and the card's two switches.
  profile: {
    name: feed?.profile?.name ?? "",
    biography: feed?.profile?.biography ?? "",
    posts: feed?.profile?.posts ?? null,
    followers: feed?.profile?.followers ?? null,
    following: feed?.profile?.following ?? null,
    pictureUrl: feed?.profile?.pictureUrl ?? "",
    fetchedAt: feed?.profile?.fetchedAt ?? null,
  },
  profileOverride: {
    name: feed?.profileOverride?.name ?? "",
    biography: feed?.profileOverride?.biography ?? "",
    posts: feed?.profileOverride?.posts ?? null,
    followers: feed?.profileOverride?.followers ?? null,
    following: feed?.profileOverride?.following ?? null,
  },
  showCounts: feed?.showCounts ?? true,
  showBio: feed?.showBio ?? true,
});

/** What the admin may know of the saved token: whose it is and when it was renewed, never the token itself. */
const connectionView = (connection: Partial<IInstagramConnection> | null) => ({
  connected: !!connection?.tokenEnc,
  username: connection?.username ?? "",
  accountType: connection?.accountType ?? "",
  tokenRefreshedAt: connection?.tokenRefreshedAt ?? null,
});

const reelView = (reel: IInstagramReel) => ({
  _id: reel._id,
  permalink: reel.permalink,
  caption: reel.caption,
  imageUrl: reel.imageUrl,
  postedAt: reel.postedAt,
  hidden: reel.hidden,
});

async function stateOf(repo: InstagramRepository) {
  const [feed, reels, posts, connection, serpApiKey] = await Promise.all([
    repo.getFeed(),
    repo.listReels("reel"),
    repo.listReels("post"),
    repo.getConnection(),
    serpApiKeyFor(repo.restaurantId),
  ]);
  return {
    feed: feedView(feed),
    reels: reels.map(reelView),
    posts: posts.map(reelView),
    connection: connectionView(connection),
    // Only whether a key is saved, never the key. It is the one key Google reviews use too.
    serpApi: { hasKey: !!serpApiKey },
  };
}

export async function getInstagram(ctx: RequestContext) {
  return stateOf(new InstagramRepository(ctx.restaurantId));
}

export async function updateFeed(ctx: RequestContext, input: UpdateFeedInput) {
  const repo = new InstagramRepository(ctx.restaurantId);
  const [before, connection] = await Promise.all([repo.getFeed(), repo.getConnection()]);
  let { username, pageUrl } = input;
  if (connection) {
    // With a token the page is the token's own account; the link only has to agree with it.
    if (username && username !== connection.username) {
      throw new HttpError(400, `The connected access token is for @${connection.username}. Remove the token to use another page.`);
    }
    username = connection.username;
    pageUrl = instagramPageUrl(username);
  }
  if (input.enabled && !username) {
    throw new HttpError(400, "Enter your Instagram page link, or connect an access token, to turn this on");
  }
  if (input.useSerpApi && !(await serpApiKeyFor(ctx.restaurantId))) {
    throw new HttpError(400, "Save your SerpApi key first, then switch on reading through SerpApi");
  }
  // Another page is another set of reels: the old ones would not be this restaurant's page any more.
  const changedPage = !!before?.username && before.username !== username;
  await repo.saveFeed({
    enabled: input.enabled,
    maxItems: input.maxItems,
    postsMaxItems: input.postsMaxItems,
    useSerpApi: input.useSerpApi,
    username,
    pageUrl,
    ...(changedPage && { lastStatus: "never" as const, lastError: "", lastFetchedAt: null, lastAttemptAt: null }),
  });
  if (changedPage) {
    await dropAllReels(repo);
    await clearProfile(repo, before);
  }
  await writeAudit(
    ctx,
    "instagram.settings",
    input.enabled ? `Instagram reels fetch is on for @${username}` : "Instagram reels fetch is off"
  );
  return stateOf(repo);
}

/** Saves the SerpApi key (checked with SerpApi first). It is shared with Google reviews, which use the same account. */
export async function saveSerpApiKey(ctx: RequestContext, key: string) {
  try {
    await checkSerpApiKey(key);
  } catch (err) {
    if (err instanceof InstagramFetchError) throw new HttpError(400, err.message);
    throw err;
  }
  await storeSerpApiKey(ctx.restaurantId, key);
  await writeAudit(ctx, "instagram.serpapi", "Saved the SerpApi key");
  return stateOf(new InstagramRepository(ctx.restaurantId));
}

/** Saves an Instagram access token after Instagram has said whose it is; from then on the reels come from Instagram's API. */
export async function connectToken(ctx: RequestContext, token: string) {
  const repo = new InstagramRepository(ctx.restaurantId);
  let who: { username: string; accountType: string };
  try {
    who = await checkToken(token);
  } catch (err) {
    if (err instanceof InstagramFetchError) throw new HttpError(400, err.message);
    throw err;
  }
  const feed = await repo.getFeed();
  if (feed?.username && feed.username !== who.username) {
    throw new HttpError(
      400,
      `That token is for @${who.username}, but the page link is @${feed.username}. Change the link or use a token for @${feed.username}.`
    );
  }
  await repo.saveConnection({
    tokenEnc: sealSecret(token),
    username: who.username,
    accountType: who.accountType,
    tokenRefreshedAt: new Date(),
  });
  await repo.saveFeed({ username: who.username, pageUrl: instagramPageUrl(who.username) });
  await writeAudit(ctx, "instagram.token", `Connected an Instagram access token for @${who.username}`);
  return stateOf(repo);
}

export async function disconnectToken(ctx: RequestContext) {
  const repo = new InstagramRepository(ctx.restaurantId);
  await repo.deleteConnection();
  await writeAudit(ctx, "instagram.token", "Removed the Instagram access token");
  return stateOf(repo);
}

async function dropAllReels(repo: InstagramRepository) {
  const all = await repo.listReels();
  await repo.deleteReels(all.map((r) => r._id));
  await Promise.all(all.filter((r) => r.imageName).map((r) => removeThumbnail(r.imageName)));
}

async function removeThumbnail(name: string) {
  try {
    await deleteObject("banner", name);
  } catch {
    // A thumbnail that is already gone is not a problem.
  }
}

/** Saves our own copy of a reel's thumbnail; an empty result means it could not be copied (the tile shows a placeholder). */
async function saveThumbnail(reel: FetchedReel): Promise<{ imageUrl: string; imageName: string }> {
  const shortcode = reel.shortcode;
  let image: Awaited<ReturnType<typeof downloadThumbnail>> = null;
  for (const url of [reel.thumbnailUrl, ...(reel.altThumbnailUrls ?? [])]) {
    if (url && (image = await downloadThumbnail(url))) break;
  }
  if (!image) return { imageUrl: "", imageName: "" };
  const imageName = `instagram-${shortcode}.${image.ext}`;
  try {
    const stored = await putObject("banner", imageName, image.data, image.contentType);
    return { imageUrl: stored.url ?? "", imageName: stored.url ? imageName : "" };
  } catch {
    return { imageUrl: "", imageName: "" };
  }
}

/** Forgets the fetched page details and removes the saved profile picture (another page, or a fresh start). */
async function clearProfile(repo: InstagramRepository, feed: Partial<IInstagramFeed> | null) {
  if (feed?.profile?.pictureName) await removeThumbnail(feed.profile.pictureName);
  await repo.saveFeed({
    profile: { name: "", biography: "", posts: null, followers: null, following: null, pictureUrl: "", pictureName: "", fetchedAt: null },
  });
}

/** Keeps the page's fetched details, with our own copy of the profile picture (the old copy is replaced). */
async function saveProfile(repo: InstagramRepository, profile: FetchedProfile) {
  const before = (await repo.getFeed())?.profile;
  let pictureUrl = before?.pictureUrl ?? "";
  let pictureName = before?.pictureName ?? "";
  for (const url of [profile.pictureUrl, ...(profile.altPictureUrls ?? [])]) {
    const image = url ? await downloadThumbnail(url) : null;
    if (!image) continue;
    // A new name each time, so browsers do not keep showing an old picture from their cache.
    const name = `instagram-profile-${profile.username}-${Date.now()}.${image.ext}`;
    try {
      const stored = await putObject("banner", name, image.data, image.contentType);
      if (stored.url) {
        if (pictureName && pictureName !== name) await removeThumbnail(pictureName);
        pictureUrl = stored.url;
        pictureName = name;
      }
    } catch {
      // Keep the picture saved before.
    }
    break;
  }
  await repo.saveFeed({
    profile: {
      name: profile.name || before?.name || "",
      biography: profile.biography || before?.biography || "",
      posts: profile.posts ?? before?.posts ?? null,
      followers: profile.followers ?? before?.followers ?? null,
      following: profile.following ?? before?.following ?? null,
      pictureUrl,
      pictureName,
      fetchedAt: new Date(),
    },
  });
}

/** The reels through Instagram's API with the saved token, renewing the token first when it is a month old. */
async function fetchWithToken(repo: InstagramRepository, connection: IInstagramConnection): Promise<FetchResult> {
  let token = openSecret(connection.tokenEnc);
  if (!token) {
    throw new InstagramFetchError(
      "The saved access token can no longer be read (the server's secret changed). Paste the token again.",
      "token"
    );
  }
  if (Date.now() - new Date(connection.tokenRefreshedAt).getTime() > TOKEN_RENEW_AFTER_MS) {
    try {
      token = await renewToken(token);
      await repo.saveConnection({ tokenEnc: sealSecret(token), tokenRefreshedAt: new Date() });
    } catch (err) {
      // A dead token is the answer; any other trouble with renewing is tried again next time.
      if (err instanceof InstagramFetchError && err.kind === "token") throw err;
    }
  }
  const [items, profile] = await Promise.all([fetchApiReels(token), fetchApiProfile(token)]);
  return { items, profile };
}

/**
 * Reads the page's newest reels and photo posts and saves the new ones (each once, by shortcode). Items already saved
 * keep whatever the admin did with them (hidden stays hidden). When Instagram refuses, the saved ones stay as they are
 * and the reason is kept for the admin screen.
 */
async function runFetch(restaurantId: string): Promise<{ added: number; addedPosts: number }> {
  const repo = new InstagramRepository(restaurantId);
  const [feed, connection] = await Promise.all([repo.getFeed(), repo.getConnection()]);
  if (!feed?.username && !connection) {
    throw new HttpError(400, "Enter your Instagram page link first, or connect an access token");
  }
  const attemptedAt = new Date();
  try {
    // With a token the reels come from Instagram's own API; else through SerpApi when that is switched on; else from the
    // public page (which Instagram often refuses to servers).
    let result: FetchResult;
    if (connection?.tokenEnc) {
      result = await fetchWithToken(repo, connection);
    } else if (feed?.useSerpApi) {
      const key = await serpApiKeyFor(restaurantId);
      if (!key) {
        throw new InstagramFetchError("Reading through SerpApi is on, but no SerpApi key is saved. Save the key again.", "serpapi");
      }
      result = await fetchSerpApiReels(feed.username, key);
    } else {
      result = await fetchPageReels(feed!.username);
    }
    const fetched: FetchedReel[] = result.items;
    let added = 0;
    let addedPosts = 0;
    // Oldest first, so items without a date, found together, keep Instagram's order (newest first) once listed.
    for (const reel of [...fetched].reverse()) {
      const existing = await repo.findByShortcode(reel.shortcode);
      if (existing) {
        existing.kind = reel.kind;
        existing.caption = reel.caption;
        existing.permalink = reel.permalink;
        if (reel.postedAt) existing.postedAt = reel.postedAt;
        if (!existing.imageUrl) Object.assign(existing, await saveThumbnail(reel));
        await existing.save();
      } else {
        await repo.createReel({
          kind: reel.kind,
          shortcode: reel.shortcode,
          permalink: reel.permalink,
          caption: reel.caption,
          postedAt: reel.postedAt,
          ...(await saveThumbnail(reel)),
        });
        if (reel.kind === "post") addedPosts += 1;
        else added += 1;
      }
    }
    const old = [...(await repo.listReels("reel")).slice(KEEP), ...(await repo.listReels("post")).slice(KEEP)];
    if (old.length) {
      await repo.deleteReels(old.map((r) => r._id));
      await Promise.all(old.filter((r) => r.imageName).map((r) => removeThumbnail(r.imageName)));
    }
    // The page's details (name, bio, counts, picture) when this source gave them; a failure here is not a failed fetch.
    if (result.profile) {
      try {
        await saveProfile(repo, result.profile);
      } catch {
        // The details from the last time stay.
      }
    }
    await repo.saveFeed({
      lastAttemptAt: attemptedAt,
      lastFetchedAt: new Date(),
      lastStatus: "ok",
      lastError: "",
    });
    return { added, addedPosts };
  } catch (err) {
    const message =
      err instanceof InstagramFetchError ? err.message : "Something went wrong while saving the reels. Try again.";
    await repo.saveFeed({ lastAttemptAt: attemptedAt, lastStatus: "failed", lastError: message });
    if (err instanceof InstagramFetchError) return { added: 0, addedPosts: 0 };
    throw err;
  }
}

/** "Fetch now" on the admin page. Instagram refusing is not an error of the request: the status in the answer says so. */
export async function fetchNow(ctx: RequestContext) {
  if (running.has(ctx.restaurantId)) throw new HttpError(409, "A fetch is already running. Wait a moment.");
  running.add(ctx.restaurantId);
  try {
    const { added, addedPosts } = await runFetch(ctx.restaurantId);
    const state = await stateOf(new InstagramRepository(ctx.restaurantId));
    if (state.feed.lastStatus === "ok") {
      await writeAudit(ctx, "instagram.fetch", `Fetched Instagram reels (${added} new) and posts (${addedPosts} new)`);
    }
    return { ...state, added, addedPosts };
  } finally {
    running.delete(ctx.restaurantId);
  }
}

export async function setReelHidden(ctx: RequestContext, id: string, hidden: boolean) {
  const reel = await new InstagramRepository(ctx.restaurantId).findReel(id);
  if (!reel) throw new HttpError(404, "Reel not found");
  reel.hidden = hidden;
  await reel.save();
  const what = reel.kind === "post" ? "post" : "reel";
  await writeAudit(ctx, "instagram.reel", `${hidden ? "Hid" : "Showed"} an Instagram ${what} on the landing page`);
  return reelView(reel.toObject());
}

/** The reels the landing page shows from the fetched ones (newest first, hidden ones left out), in the shape of its own reels. */
export async function publicReels(restaurantId: string) {
  const repo = new InstagramRepository(restaurantId);
  const feed = await repo.getFeed();
  if (!feed?.enabled) return [];
  const reels = await repo.visibleReels(feed.maxItems);
  return reels.map((r) => ({ caption: r.caption, url: r.permalink, imageUrl: r.imageUrl }));
}

/** The owner's own wording for the profile card (empty or null = the fetched value) and its switches. */
export async function updateProfile(ctx: RequestContext, input: ProfileInput) {
  const repo = new InstagramRepository(ctx.restaurantId);
  await repo.saveFeed({
    profileOverride: {
      name: input.name,
      biography: input.biography,
      posts: input.posts,
      followers: input.followers,
      following: input.following,
    },
    showCounts: input.showCounts,
    showBio: input.showBio,
  });
  await writeAudit(ctx, "instagram.profile", "Changed the Instagram page details shown on the landing page");
  return stateOf(repo);
}

/**
 * The profile card of the reels section: the fetched details with the owner's own in their place where typed, the
 * counts and bio only when switched on. Null when there is nothing to show (no page link and nothing typed).
 */
export async function publicProfile(restaurantId: string) {
  const feed = await new InstagramRepository(restaurantId).getFeed();
  if (!feed) return null;
  const fetched = feed.enabled ? feed.profile : null;
  const own = feed.profileOverride;
  const name = own?.name || fetched?.name || "";
  const biography = own?.biography || fetched?.biography || "";
  if (!feed.username && !name && !biography) return null;
  const pick = (key: "posts" | "followers" | "following") => own?.[key] ?? fetched?.[key] ?? null;
  return {
    username: feed.username,
    pageUrl: feed.pageUrl,
    name,
    biography: feed.showBio === false ? "" : biography,
    pictureUrl: fetched?.pictureUrl ?? "",
    counts:
      feed.showCounts === false
        ? null
        : { posts: pick("posts"), followers: pick("followers"), following: pick("following") },
  };
}

/** The photo posts "Latest posts" shows (newest first, hidden ones left out, up to the chosen number); none while off. */
export async function publicPosts(restaurantId: string) {
  const repo = new InstagramRepository(restaurantId);
  const feed = await repo.getFeed();
  if (!feed?.enabled) return [];
  const posts = await repo.visibleReels(feed.postsMaxItems ?? 5, "post");
  return posts.map((p) => ({ caption: p.caption, url: p.permalink, imageUrl: p.imageUrl }));
}

/**
 * Called by the landing page: fetches again when the last attempt is old (6 hours, or 1 hour after a failure). It never
 * makes the visitor wait, and only one fetch runs at a time.
 */
export async function refreshIfStale(restaurantId: string): Promise<void> {
  if (running.has(restaurantId)) return;
  const repo = new InstagramRepository(restaurantId);
  const feed = await repo.getFeed();
  if (!feed?.enabled || !feed.username) return;
  const slow = feed.useSerpApi && !(await repo.getConnection());
  const wait =
    feed.lastStatus === "failed" ? REFRESH_AFTER_FAILED_MS : slow ? REFRESH_AFTER_OK_SERPAPI_MS : REFRESH_AFTER_OK_MS;
  const last = feed.lastAttemptAt ? new Date(feed.lastAttemptAt) : null;
  if (last && Date.now() - last.getTime() < wait) return;
  if (!(await repo.claimAttempt(last, new Date()))) return;
  running.add(restaurantId);
  try {
    await runFetch(restaurantId);
  } finally {
    running.delete(restaurantId);
  }
}
