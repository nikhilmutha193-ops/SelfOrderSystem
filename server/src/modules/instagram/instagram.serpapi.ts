import {
  countOf,
  FetchedProfile,
  FetchedReel,
  FetchResult,
  InstagramFetchError,
  kindOf,
  profileOf,
  reelOf,
} from "./instagram.fetch";

/**
 * Reads a page's reels through SerpApi's Instagram Profile engine (`engine=instagram_profile&profile_id=<username>`),
 * a paid service that gets around Instagram's refusal of servers. The answer's `profile_results.posts[]` holds each
 * post's `shortcode`, `is_video`, `product_type`, `media_captions[]`, `accessibility_caption` and picture links
 * (`display_url`, `thumbnail_src` and SerpApi's own copies `serpapi_display_url`, `serpapi_thumbnail_src`); there is no
 * date field, link or video address, so the date comes from the alt text when it has one and the link is built from the
 * shortcode. Each search is one of the plan's monthly searches, so a fetch asks for one page, and a second only when the
 * first held too few reels. Nothing here throws anything but InstagramFetchError, and no message holds the API key.
 */
const ENDPOINT = "https://serpapi.com/search.json";
const TIMEOUT_MS = 25_000;
const MAX_REELS = 12;
const MAX_PAGES = 2;
/** A second page is only worth a search when the first one gave fewer reels than this. */
const ENOUGH_REELS = 4;

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const text = (value: unknown): string => (typeof value === "string" ? value : "");

const KEY_REJECTED = "SerpApi did not accept the API key. Check the key and save it again.";
const UNEXPECTED = "SerpApi answered, but not in the form expected, so no reels could be read.";

/** "Video by Name on September 05, 2026. ..." -> that day (noon UTC, so no timezone moves it to another date). */
function dateFromAltText(alt: string): Date | null {
  const match = /\bon ([A-Za-z]+) (\d{1,2}), (\d{4})\b/.exec(alt);
  if (!match) return null;
  const month = MONTHS.indexOf(match[1].toLowerCase());
  const day = Number(match[2]);
  const year = Number(match[3]);
  if (month < 0 || day < 1 || day > 31) return null;
  const date = new Date(Date.UTC(year, month, day, 12));
  return date.getUTCMonth() === month ? date : null;
}

function firstCaption(captions: unknown): string {
  if (typeof captions === "string") return captions;
  return Array.isArray(captions) ? (captions.find((c) => typeof c === "string" && c.trim()) ?? "") : "";
}

/**
 * The page's details in SerpApi's `profile_results`: the name, bio, counts and picture. The field names are read
 * tolerantly (SerpApi's documentation shows `full_name`, `biography`, `followers`, `following`, `posts` and
 * `profile_pic_url`, with its own copy of the picture first when it gives one).
 */
function parseSerpApiInfo(profile: Record<string, unknown>): FetchedProfile | null {
  const pictures = [profile.serpapi_profile_pic_url, profile.profile_pic_url_hd, profile.profile_pic_url, profile.profile_picture]
    .map(text)
    .filter((url, i, all) => url && all.indexOf(url) === i);
  return profileOf({
    username: text(profile.username),
    name: text(profile.full_name) || text(profile.name),
    biography: text(profile.biography) || text(profile.bio),
    posts: countOf(profile.posts_count ?? profile.media_count ?? (Array.isArray(profile.posts) ? undefined : profile.posts)),
    followers: countOf(profile.followers ?? profile.followers_count),
    following: countOf(profile.following ?? profile.following_count),
    pictureUrl: pictures[0] ?? "",
    altPictureUrls: pictures.slice(1),
  });
}

/** The reels in one page of the answer, the page's details, and the token for the next page ("" when there is none). */
export function parseSerpApiProfile(json: unknown): { reels: FetchedReel[]; profile: FetchedProfile | null; nextToken: string } {
  if (!isRecord(json)) throw new InstagramFetchError(UNEXPECTED, "serpapi");
  if (typeof json.error === "string" && json.error) throw serpApiError(json.error);
  const profile = isRecord(json.profile_results) ? json.profile_results : null;
  if (!profile) throw new InstagramFetchError(UNEXPECTED, "serpapi");
  if (profile.is_private === true) {
    throw new InstagramFetchError(
      "That Instagram page is private, so its reels cannot be read. Make the page public.",
      "private"
    );
  }
  const reels: FetchedReel[] = [];
  for (const post of Array.isArray(profile.posts) ? profile.posts : []) {
    if (!isRecord(post)) continue;
    // Reels are "clips" (or a plain video); photos and albums are posts; old IGTV videos are left out.
    const kind = kindOf(post.is_video === true, text(post.product_type));
    if (!kind) continue;
    // SerpApi's own copy of the picture first (it does not expire), then Instagram's.
    const pictures = [post.serpapi_display_url, post.display_url, post.serpapi_thumbnail_src, post.thumbnail_src]
      .map(text)
      .filter((url, i, all) => url && all.indexOf(url) === i);
    const reel = reelOf(
      text(post.shortcode),
      firstCaption(post.media_captions),
      pictures[0] ?? "",
      dateFromAltText(text(post.accessibility_caption)),
      kind
    );
    if (reel) reels.push({ ...reel, altThumbnailUrls: pictures.slice(1) });
  }
  const paging = isRecord(json.serpapi_pagination) ? json.serpapi_pagination : null;
  return { reels, profile: parseSerpApiInfo(profile), nextToken: text(paging?.next_page_token) };
}

/** SerpApi's own words for what went wrong, with the key problem named plainly. */
function serpApiError(message: string, status?: number): InstagramFetchError {
  if (status === 401 || /api[ _-]?key/i.test(message)) return new InstagramFetchError(KEY_REJECTED, "serpapi");
  const shown = message.replace(/\s+/g, " ").trim().slice(0, 200);
  return new InstagramFetchError(
    `SerpApi answered with an error${status ? ` (HTTP ${status})` : ""}: ${shown || "no details given"}`,
    "serpapi"
  );
}

async function getPage(username: string, apiKey: string, nextToken: string): Promise<unknown> {
  const url = new URL(ENDPOINT);
  url.searchParams.set("engine", "instagram_profile");
  url.searchParams.set("profile_id", username);
  if (nextToken) url.searchParams.set("next_page_token", nextToken);
  url.searchParams.set("api_key", apiKey);
  let res: Response;
  try {
    res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch {
    throw new InstagramFetchError("Could not reach SerpApi. Check the server's internet connection and try again.", "network");
  }
  const body: unknown = await res.json().catch(() => null);
  if (!res.ok) throw serpApiError(isRecord(body) ? text(body.error) : "", res.status);
  return body;
}

export async function fetchSerpApiReels(username: string, apiKey: string): Promise<FetchResult> {
  const found = new Map<string, FetchedReel>();
  let nextToken = "";
  let profile: FetchedProfile | null = null;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const parsed = parseSerpApiProfile(await getPage(username, apiKey, nextToken));
    profile ??= parsed.profile;
    for (const reel of parsed.reels) if (!found.has(reel.shortcode)) found.set(reel.shortcode, reel);
    nextToken = parsed.nextToken;
    const reelCount = Array.from(found.values()).filter((r) => r.kind === "reel").length;
    if (!nextToken || reelCount >= ENOUGH_REELS) break;
  }
  const all = Array.from(found.values());
  const out: FetchedReel[] = [];
  for (const kind of ["reel", "post"] as const) {
    const items = all.filter((i) => i.kind === kind).slice(0, MAX_REELS);
    // Dates come from alt text that some posts lack. Mixed dated and undated items would sort wrongly against each other,
    // so dates are used only when every one of a kind has one; otherwise SerpApi's own order (newest first) is kept.
    if (items.some((item) => !item.postedAt)) for (const item of items) item.postedAt = null;
    out.push(...items);
  }
  return { items: out, profile };
}

/**
 * Checks a SerpApi key with SerpApi's account endpoint, which does not use up a search. Only a clear "no" counts as a
 * bad key; anything else (SerpApi down, an answer that is not understood) lets the key be saved.
 */
export async function checkSerpApiKey(apiKey: string): Promise<void> {
  const url = new URL("https://serpapi.com/account.json");
  url.searchParams.set("api_key", apiKey);
  let res: Response;
  try {
    res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch {
    throw new InstagramFetchError("Could not reach SerpApi to check the key. Try again in a moment.", "network");
  }
  const body: unknown = await res.json().catch(() => null);
  const message = isRecord(body) ? text(body.error) : "";
  if (res.status === 401 || res.status === 403 || /api[ _-]?key/i.test(message)) {
    throw new InstagramFetchError(KEY_REJECTED, "serpapi");
  }
}
