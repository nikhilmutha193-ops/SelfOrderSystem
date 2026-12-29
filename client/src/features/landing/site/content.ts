import type { LandingContent } from "../../../lib/types";

/** The dishes drawn in the site's artwork (`<symbol>` ids in `art.ts`), found from a dish's name. */
const DISH_ART: [RegExp, string][] = [
  [/masala\s*dosa/i, "#d-masala"],
  [/podi\s*dosa/i, "#d-podi"],
  [/uttap/i, "#d-utt"],
  [/dosa|dose/i, "#d-dosa"],
  [/t+hatte|tatte/i, "#d-tatte"],
  [/podi\s*idl/i, "#d-podiidli"],
  [/idl/i, "#d-idli"],
  [/sambar\s*vada/i, "#d-sambar"],
  [/vada|vadai/i, "#d-vada"],
  [/kesari/i, "#d-kesari"],
  [/pak\b/i, "#d-pak"],
  [/bella|jaggery/i, "#d-bella"],
  [/milo|malt/i, "#d-milo"],
  [/kaff|coffee|kapi/i, "#d-kaffi"],
];

/** The drawn plate for a dish, or null when the artwork has none like it. */
export function dishArt(name: string): string | null {
  return DISH_ART.find(([re]) => re.test(name))?.[1] ?? null;
}

/** The six little films of "Meet the dishes", in the order the design shows them. */
export const FILMS = [
  { key: "A", match: /dosa|dose/i, seconds: 11, bg: "#f0a92b" },
  { key: "B", match: /kaff|coffee|kapi/i, seconds: 8, bg: "#1c5a2b" },
  { key: "C", match: /idl/i, seconds: 8, bg: "#f7c93e" },
  { key: "D", match: /vada|vadai/i, seconds: 8, bg: "#8a4a1d" },
  { key: "E", match: /t+hatte|tatte/i, seconds: 8, bg: "#a92f17" },
  { key: "F", match: /milo|malt|chocolate/i, seconds: 8, bg: "#6e120c" },
] as const;
export type FilmKey = (typeof FILMS)[number]["key"];

/** The dishes the design introduces, used while the owner has not listed any under What We Serve. */
export const FALLBACK_DISHES = [
  {
    title: "Benne dosa",
    text: "It comes from Davangere in Karnataka. Batter spreads on a hot tawa, then come butter, a sprinkle of spicy podi and a scoop of potato masala.",
    imageUrl: "",
  },
  {
    title: "Filter kaffi",
    text: "Decoction and hot milk go from tumbler to davara and back again. That long pour is the metre pull, and it makes the froth.",
    imageUrl: "",
  },
  {
    title: "Steamed idli",
    text: "Rice and urad dal batter, left to ferment, then steamed under a brass lid until soft. Best with hot sambar.",
    imageUrl: "",
  },
  {
    title: "Medu vada",
    text: "Urad dal batter, shaped into rings and fried until crunchy outside and soft in the middle.",
    imageUrl: "",
  },
  {
    title: "Tatte idli",
    text: "Tatte means plate in Kannada, and that’s the shape: one wide, soft idli with butter melting on top and a sprinkle of podi.",
    imageUrl: "",
  },
  {
    title: "Milo",
    text: "Chocolate malt and milk in our own kolam cup, with a sipper lid to take along. A good pick if you don’t drink kaffi.",
    imageUrl: "",
  },
];

/** Each dish gets one film at most: the first unused one its name matches, in the owner's order. */
export function filmsFor(titles: string[]): (FilmKey | null)[] {
  const used = new Set<FilmKey>();
  return titles.map((title) => {
    // "Tatte idli" must take the tatte film, not the idli one.
    const film =
      FILMS.find((f) => f.key === "E" && !used.has(f.key) && f.match.test(title)) ??
      FILMS.find((f) => !used.has(f.key) && f.match.test(title) && !(f.key === "C" && FILMS[4].match.test(title)));
    if (!film) return null;
    used.add(film.key);
    return film.key;
  });
}

/** The words of the drawn scenes; the server keeps the same defaults. */
export const DEFAULT_SCENES: NonNullable<LandingContent["scenes"]> = {
  jaipur: {
    enabled: true,
    title: "Bengaluru taste in the Pink City",
    text: "Butter dosa and filter kaffi have found a home in Jaipur. After the sights, the darshan or an evening walk, come in for something hot.",
    places: [
      {
        title: "Hawa Mahal",
        text: "The Palace of Winds, built in 1799, with hundreds of little windows looking over the old city.",
      },
      {
        title: "Govind Dev Ji Temple",
        text: "Krishna’s temple in the City Palace complex, where the day moves from one aarti to the next.",
      },
      {
        title: "Jawahar Circle",
        text: "A big round garden with the painted Patrika Gate, at its best as evening comes on.",
      },
    ],
  },
  tiffin: {
    enabled: true,
    title: "Tiffin on the table",
    text: "Crisp dosa, soft idli, crunchy vada and kaffi with a good head of froth. Order one of each and share.",
    buttonLabel: "Choose your plates",
  },
  kaffi: {
    enabled: true,
    title: "Slow drip, long pour",
    text: "Hot water drips through ground coffee in a two-storey filter. The decoction meets hot milk, then goes back and forth between tumbler and davara until it froths.",
    steps: [
      { title: "Drip", text: "Dark decoction" },
      { title: "Mix", text: "Hot milk, sugar" },
      { title: "Pull", text: "Pour until frothy" },
    ],
  },
};

/** "@benne.kaffi" from an Instagram link, or "" for anything else. */
export function instagramHandle(url: string): string {
  const m = /instagram\.com\/([A-Za-z0-9._]+)/i.exec(url);
  return m && !["p", "reel", "reels", "explore", "stories"].includes(m[1].toLowerCase()) ? `@${m[1]}` : "";
}

/** ₹120 or ₹120.50. */
export function rupees(price: number): string {
  return `₹${Number.isInteger(price) ? price : price.toFixed(2)}`;
}

/** Whether the name is the one the drawn wordmark spells (then the hero draws it instead of typing it). */
export function isBenneKaffi(name: string): boolean {
  return name.toLowerCase().replace(/[^a-z]/g, "") === "bennekaffi";
}

/** 3120 -> "3.1K", 1250000 -> "1.3M", as Instagram writes them. */
export function shortCount(n: number): string {
  if (n < 1000) return String(n);
  const [value, unit] = n < 1_000_000 ? [n / 1000, "K"] : [n / 1_000_000, "M"];
  return `${value >= 100 ? Math.round(value) : value.toFixed(1).replace(/\.0$/, "")}${unit}`;
}

/** Whether a link stays on this page (#section). */
export const isSectionLink = (href: string) => href.startsWith("#");
