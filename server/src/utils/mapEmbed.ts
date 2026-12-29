/**
 * The map of an outlet on the landing page ("Come and find us"), as the address of a Google Maps embed. In order:
 * the embed code the owner pasted from Google Maps (Share → Embed a map), else the outlet's map link (the place or the
 * coordinates in it; a short maps.app.goo.gl link is followed to the full one), else the address.
 */
export type MapSource = "embed" | "link" | "address" | "";

const GOOGLE = /^(www\.)?(maps\.)?google\.[a-z]{2,3}(\.[a-z]{2})?$/i;
const SHORT = /^(maps\.app\.goo\.gl|goo\.gl)$/i;

const embedOf = (query: string) => `https://maps.google.com/maps?q=${encodeURIComponent(query)}&z=16&output=embed`;

function parse(url: string): URL | null {
  try {
    const parsed = new URL(url.trim());
    return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * The embed address in what the owner pasted: the whole `<iframe ...>` code from Google Maps, or just its address.
 * Only Google Maps embeds are taken; anything else gives null.
 */
export function embedFromCode(input: string): string | null {
  const text = (input ?? "").trim();
  if (!text) return null;
  const src = /<iframe[^>]*\ssrc\s*=\s*["']([^"']+)["']/i.exec(text)?.[1] ?? text;
  const url = parse(src.replace(/&amp;/g, "&"));
  if (!url || !GOOGLE.test(url.hostname)) return null;
  const isEmbed = url.pathname.startsWith("/maps/embed") || (url.pathname.startsWith("/maps") && url.searchParams.get("output") === "embed");
  if (!isEmbed) return null;
  url.protocol = "https:";
  return url.toString();
}

/** An embed for a Google Maps link: the exact place's coordinates, else its search, else its name. */
export function embedFromLink(link: string): string | null {
  const url = parse(link);
  if (!url || !GOOGLE.test(url.hostname) || !(url.pathname.startsWith("/maps") || url.hostname.startsWith("maps."))) return null;
  const decoded = decodeURIComponent(url.pathname + url.search);
  // The place itself (!3d lat !4d lng in the data part), then the map's middle (@lat,lng).
  const place = /!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/.exec(decoded);
  if (place) return embedOf(`${place[1]},${place[2]}`);
  const query = url.searchParams.get("q") || url.searchParams.get("query") || url.searchParams.get("destination");
  if (query) return embedOf(query);
  const named = /\/maps\/place\/([^/@]+)/.exec(url.pathname)?.[1];
  if (named) return embedOf(decodeURIComponent(named).replace(/\+/g, " "));
  const centre = /@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/.exec(decoded);
  if (centre) return embedOf(`${centre[1]},${centre[2]}`);
  return null;
}

/**
 * Follows a short Google Maps link (maps.app.goo.gl) to the full link, at most 4 steps and 6 seconds in all (saving the
 * landing page waits for it); the link itself otherwise.
 */
export async function resolveShortLink(link: string): Promise<string> {
  let current = link.trim();
  const deadline = Date.now() + 6000;
  for (let step = 0; step < 4; step++) {
    const url = parse(current);
    const left = deadline - Date.now();
    if (!url || !SHORT.test(url.hostname) || left <= 0) return current;
    try {
      const res = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(left) });
      const next = res.headers.get("location");
      if (!next) return current;
      current = new URL(next, url).toString();
    } catch {
      return current;
    }
  }
  return current;
}

/** The map of an outlet and where it came from; empty when nothing gives a map (the page then draws its own). */
export async function mapFor(
  outlet: { mapEmbed?: string; mapUrl?: string; address?: string },
  restaurantName: string
): Promise<{ src: string; source: MapSource }> {
  const embed = outlet.mapEmbed ? embedFromCode(outlet.mapEmbed) : null;
  if (embed) return { src: embed, source: "embed" };
  if (outlet.mapUrl) {
    const fromLink = embedFromLink(await resolveShortLink(outlet.mapUrl));
    if (fromLink) return { src: fromLink, source: "link" };
  }
  const address = (outlet.address ?? "").replace(/\s+/g, " ").trim();
  if (address) return { src: embedOf(`${restaurantName} ${address}`.trim()), source: "address" };
  return { src: "", source: "" };
}
