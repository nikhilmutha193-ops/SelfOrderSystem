/**
 * Reads the public reels of an Instagram page from just its link. Instagram has no open way to do this for a server, so
 * this is best effort: it asks the same address Instagram's own web page uses, and Instagram may refuse (it often blocks
 * servers) or change the answer at any time. Nothing here throws anything but InstagramFetchError, whose message is
 * written for the admin screen. The caller keeps the reels it already has when a fetch fails.
 */

export type InstagramFailure = "blocked" | "notfound" | "private" | "network" | "token" | "api" | "serpapi";

export class InstagramFetchError extends Error {
  constructor(
    message: string,
    readonly kind: InstagramFailure = "blocked"
  ) {
    super(message);
  }
}

export interface FetchedReel {
  shortcode: string;
  permalink: string;
  caption: string;
  /** Instagram's own picture link; copied to our storage by the service because it expires. */
  thumbnailUrl: string;
  /** Other places the same picture can be had from, tried in order when the first one fails. */
  altThumbnailUrls?: string[];
  postedAt: Date | null;
}

const RESERVED = new Set([
  "p", "reel", "reels", "tv", "stories", "explore", "accounts", "directory", "about", "legal", "web", "developer",
  "direct", "challenge", "emails", "session", "oauth",
]);

/** The username in an Instagram page link (or typed as @name or name), or null when it is not one. */
export function parseInstagramUsername(input: string): string | null {
  let text = (input ?? "").trim();
  if (!text) return null;
  text = text.replace(/^@/, "");
  if (/^[A-Za-z][A-Za-z0-9+.-]*:\/\//.test(text) || /^(www\.|m\.)?instagram\.com\//i.test(text)) {
    let url: URL;
    try {
      url = new URL(/^[A-Za-z][A-Za-z0-9+.-]*:\/\//.test(text) ? text : `https://${text}`);
    } catch {
      return null;
    }
    if (!/^https?:$/.test(url.protocol)) return null;
    if (!/^(www\.|m\.)?instagram\.com$/i.test(url.hostname)) return null;
    text = url.pathname.split("/").filter(Boolean)[0] ?? "";
    if (RESERVED.has(text.toLowerCase())) return null;
  }
  return /^[A-Za-z0-9._]{1,30}$/.test(text) && !RESERVED.has(text.toLowerCase()) ? text.toLowerCase() : null;
}

export const instagramPageUrl = (username: string) => `https://www.instagram.com/${username}/`;

const APP_ID = "936619743392459";
const BROWSER =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";
const TIMEOUT_MS = 12_000;
const MAX_REELS = 12;

const ADVICE = "It often does this to servers. Connect an Instagram access token for a reliable fetch.";
const refused = (status: number) => `Instagram refused the server's request (HTTP ${status}). ${ADVICE}`;
const SIGN_IN_PAGE = `Instagram sent its sign-in page instead of the reels. ${ADVICE}`;
const UNEXPECTED = `Instagram answered, but not in the form expected, so no reels could be read. ${ADVICE}`;

const text = (value: unknown): string => (typeof value === "string" ? value : "");

function cleanCaption(raw: string): string {
  return raw.replace(/\s+/g, " ").trim().slice(0, 160);
}

function toDate(seconds: unknown): Date | null {
  const n = typeof seconds === "number" ? seconds : Number(seconds);
  return Number.isFinite(n) && n > 0 ? new Date(n * 1000) : null;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export function reelOf(shortcode: string, caption: string, thumbnailUrl: string, postedAt: Date | null): FetchedReel | null {
  if (!/^[A-Za-z0-9_-]{5,20}$/.test(shortcode)) return null;
  return {
    shortcode,
    permalink: `https://www.instagram.com/reel/${shortcode}/`,
    caption: cleanCaption(caption),
    thumbnailUrl,
    postedAt,
  };
}

/** The page data Instagram's web page uses: `data.user.edge_owner_to_timeline_media.edges[].node`. */
export function parseProfileJson(json: unknown): FetchedReel[] {
  const user = isRecord(json) && isRecord(json.data) && isRecord(json.data.user) ? json.data.user : null;
  if (!user) throw new InstagramFetchError(UNEXPECTED);
  if (user.is_private === true) {
    throw new InstagramFetchError(
      "That Instagram page is private, so its reels cannot be read. Make the page public.",
      "private"
    );
  }
  const media = isRecord(user.edge_owner_to_timeline_media) ? user.edge_owner_to_timeline_media : null;
  const edges = media && Array.isArray(media.edges) ? media.edges : [];
  const reels: FetchedReel[] = [];
  for (const edge of edges) {
    const node = isRecord(edge) && isRecord(edge.node) ? edge.node : null;
    if (!node) continue;
    const kind = text(node.product_type);
    // Reels are "clips"; a plain video post counts too, but not a picture, an album or an old IGTV video.
    if (!(kind === "clips" || (node.is_video === true && kind !== "igtv"))) continue;
    const captionEdges = isRecord(node.edge_media_to_caption) && Array.isArray(node.edge_media_to_caption.edges)
      ? node.edge_media_to_caption.edges
      : [];
    const first = captionEdges[0];
    const caption = isRecord(first) && isRecord(first.node) ? text(first.node.text) : "";
    const reel = reelOf(
      text(node.shortcode),
      caption,
      text(node.display_url) || text(node.thumbnail_src),
      toDate(node.taken_at_timestamp)
    );
    if (reel) reels.push(reel);
  }
  return reels;
}

/** The newer feed answer: `items[]` with `code`, `product_type`, `image_versions2.candidates[0].url`, `caption.text`. */
export function parseFeedJson(json: unknown): FetchedReel[] {
  const items = isRecord(json) && Array.isArray(json.items) ? json.items : null;
  if (!items) throw new InstagramFetchError(UNEXPECTED);
  const reels: FetchedReel[] = [];
  for (const item of items) {
    if (!isRecord(item)) continue;
    const kind = text(item.product_type);
    if (!(kind === "clips" || (item.media_type === 2 && kind !== "igtv"))) continue;
    const versions = isRecord(item.image_versions2) && Array.isArray(item.image_versions2.candidates)
      ? item.image_versions2.candidates
      : [];
    const first = versions[0];
    const reel = reelOf(
      text(item.code),
      isRecord(item.caption) ? text(item.caption.text) : "",
      isRecord(first) ? text(first.url) : "",
      toDate(item.taken_at)
    );
    if (reel) reels.push(reel);
  }
  return reels;
}

async function getJson(url: string, username: string): Promise<unknown> {
  let res: Response;
  try {
    res = await fetch(url, {
      headers: {
        "User-Agent": BROWSER,
        Accept: "*/*",
        "Accept-Language": "en-US,en;q=0.9",
        "X-IG-App-ID": APP_ID,
        Referer: instagramPageUrl(username),
      },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw new InstagramFetchError(
      "Could not reach Instagram from the server. Check its internet connection and try again.",
      "network"
    );
  }
  if (res.status === 404) {
    throw new InstagramFetchError(`No Instagram page named "${username}" was found. Check the link.`, "notfound");
  }
  if (!res.ok) throw new InstagramFetchError(refused(res.status));
  try {
    return await res.json();
  } catch {
    // Instagram answers with its sign-in page instead of data when it does not want to serve the request.
    throw new InstagramFetchError(SIGN_IN_PAGE);
  }
}

/** The newest reels of a public page (up to 12), newest first. Throws InstagramFetchError with a clear message. */
export async function fetchPageReels(username: string): Promise<FetchedReel[]> {
  const enc = encodeURIComponent(username);
  const attempts: { url: string; parse: (json: unknown) => FetchedReel[] }[] = [
    { url: `https://www.instagram.com/api/v1/users/web_profile_info/?username=${enc}`, parse: parseProfileJson },
    { url: `https://www.instagram.com/api/v1/feed/user/${enc}/username/?count=${MAX_REELS}`, parse: parseFeedJson },
  ];
  let failure: InstagramFetchError | null = null;
  for (const attempt of attempts) {
    try {
      const reels = attempt.parse(await getJson(attempt.url, username));
      return reels
        .sort((a, b) => (b.postedAt?.getTime() ?? 0) - (a.postedAt?.getTime() ?? 0))
        .slice(0, MAX_REELS);
    } catch (err) {
      if (!(err instanceof InstagramFetchError)) throw err;
      // Private comes from the page's own data, so it is certain. "Not found" is certain only from the first address:
      // after that address was refused, a 404 from the other one may just be Instagram turning the request away.
      if (err.kind === "private" || (err.kind === "notfound" && failure === null)) throw err;
      failure ??= err;
    }
  }
  throw failure ?? new InstagramFetchError(UNEXPECTED);
}

const IMAGE_HOST = /(^|\.)(cdninstagram\.com|fbcdn\.net|serpapi\.com)$/i;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const IMAGE_TYPES: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };

/** Downloads a thumbnail. Only Instagram's own picture servers (and SerpApi's copies of them) are asked, whatever address the data holds. */
export async function downloadThumbnail(
  url: string
): Promise<{ data: Buffer; contentType: string; ext: string } | null> {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" || !IMAGE_HOST.test(parsed.hostname)) return null;
  try {
    const res = await fetch(parsed, { headers: { "User-Agent": BROWSER }, signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res.ok) return null;
    const contentType = (res.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
    const ext = IMAGE_TYPES[contentType];
    if (!ext) return null;
    const data = Buffer.from(await res.arrayBuffer());
    if (data.length === 0 || data.length > MAX_IMAGE_BYTES) return null;
    return { data, contentType, ext };
  } catch {
    return null;
  }
}
