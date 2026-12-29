/**
 * Instagram's own API ("Instagram API with Instagram login"): reads the reels of the account an access token belongs to.
 * Unlike reading the public page this is meant for servers, so it does not get refused. Errors are InstagramFetchError
 * with a message written for the admin screen.
 */
import {
  countOf,
  FetchedProfile,
  FetchedReel,
  InstagramFetchError,
  newestOfEach,
  profileOf,
  reelOf,
} from "./instagram.fetch";

const GRAPH = "https://graph.instagram.com";
const TIMEOUT_MS = 12_000;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const text = (value: unknown) => (typeof value === "string" ? value : "");

const TOKEN_REJECTED =
  "Instagram rejected the access token. It may have expired or been revoked: generate a new one and paste it again.";

async function call(path: string, params: Record<string, string>): Promise<Record<string, unknown>> {
  const url = `${GRAPH}${path}?${new URLSearchParams(params)}`;
  let res: Response;
  try {
    res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch {
    throw new InstagramFetchError(
      "Could not reach Instagram from the server. Check its internet connection and try again.",
      "network"
    );
  }
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    // Not JSON: handled below by the status.
  }
  if (res.ok && isRecord(body)) return body;
  const error = isRecord(body) && isRecord(body.error) ? body.error : null;
  // Code 190 is Instagram's "this access token is not valid (any more)".
  if (res.status === 401 || (error && (error.code === 190 || text(error.type) === "OAuthException"))) {
    throw new InstagramFetchError(TOKEN_REJECTED, "token");
  }
  const detail = error ? text(error.message) : "";
  throw new InstagramFetchError(
    `Instagram's API answered with an error (HTTP ${res.status})${detail ? `: ${detail}` : "."}`,
    "api"
  );
}

/** Who a token belongs to; used to check a pasted token before it is saved. */
export async function checkToken(token: string): Promise<{ username: string; accountType: string }> {
  const me = await call("/me", { fields: "username,account_type", access_token: token });
  const username = text(me.username).toLowerCase();
  if (!username) throw new InstagramFetchError("Instagram did not say whose token this is. Generate a new one.", "api");
  return { username, accountType: text(me.account_type) };
}

/** A fresh 60-day token from one that is still valid (Instagram allows it for tokens older than a day). */
export async function renewToken(token: string): Promise<string> {
  const renewed = await call("/refresh_access_token", { grant_type: "ig_refresh_token", access_token: token });
  const next = text(renewed.access_token);
  if (!next) throw new InstagramFetchError("Instagram did not renew the access token.", "api");
  return next;
}

/**
 * The account's own details for the profile card: name, bio, the counts and the profile picture. Best effort: any
 * trouble (an account type that does not share them) gives null, and the reels are fetched all the same.
 */
export async function fetchApiProfile(token: string): Promise<FetchedProfile | null> {
  try {
    const me = await call("/me", {
      fields: "username,name,biography,followers_count,follows_count,media_count,profile_picture_url",
      access_token: token,
    });
    return profileOf({
      username: text(me.username),
      name: text(me.name),
      biography: text(me.biography),
      posts: countOf(me.media_count),
      followers: countOf(me.followers_count),
      following: countOf(me.follows_count),
      pictureUrl: text(me.profile_picture_url),
    });
  } catch {
    return null;
  }
}

/** The newest reels (videos) and photo posts of the token's account, newest first (up to 12 of each). */
export async function fetchApiReels(token: string): Promise<FetchedReel[]> {
  const body = await call("/me/media", {
    fields: "id,caption,media_type,media_product_type,media_url,thumbnail_url,permalink,timestamp",
    limit: "50",
    access_token: token,
  });
  const data = Array.isArray(body.data) ? body.data : [];
  const reels: FetchedReel[] = [];
  for (const media of data) {
    if (!isRecord(media)) continue;
    // Reels are "REELS"; a plain video post counts too, as it does when the page is read. A photo or an album is a post
    // (an album's media_url is its first picture).
    const isReel = media.media_product_type === "REELS" || media.media_type === "VIDEO";
    const isPost = media.media_type === "IMAGE" || media.media_type === "CAROUSEL_ALBUM";
    if (!isReel && !isPost) continue;
    const code = /instagram\.com\/(?:[A-Za-z0-9_.]+\/)?(?:reel|reels|p|tv)\/([A-Za-z0-9_-]{5,20})/.exec(text(media.permalink))?.[1];
    const posted = Date.parse(text(media.timestamp).replace(/([+-]\d{2})(\d{2})$/, "$1:$2"));
    const reel = reelOf(
      code ?? "",
      text(media.caption),
      isReel ? text(media.thumbnail_url) || text(media.media_url) : text(media.media_url) || text(media.thumbnail_url),
      Number.isFinite(posted) ? new Date(posted) : null,
      isReel ? "reel" : "post"
    );
    if (reel) reels.push(reel);
  }
  return newestOfEach(reels);
}
