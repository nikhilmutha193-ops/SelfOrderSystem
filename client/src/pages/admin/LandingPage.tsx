import { useEffect, useMemo, useState } from "react";

import { InstagramReelsPanel } from "../../features/landing/components/InstagramReelsPanel";
import { DEFAULT_SCENES } from "../../features/landing/site/content";
import { useCanEdit } from "../../lib/adminAuth";
import type { LandingButtons, LandingContent } from "../../lib/types";
import { api, extractErrorMessage, uploadImage } from "../../shared/api/client";
import { usePageTour, type TourStep } from "../../shared/ui/PageTour";
import { Button, Card, ErrorText, Input, PageHeader, Select, Textarea } from "../../shared/ui/ui";

type Section = keyof LandingContent;

type Scenes = NonNullable<LandingContent["scenes"]>;

/** Every landing page button with a switch only in the Buttons card: all shown until switched off. */
const DEFAULT_BUTTONS: LandingButtons = {
  navOrder: true,
  tiffinButton: true,
  reelsFollow: true,
  postsFollow: true,
  reelPlay: true,
  reviewArrows: true,
  bandButton: true,
  directions: true,
  outletMenu: true,
  orderCardButton: true,
};

/** One group of the Buttons card: the section's name and its buttons, each with a Show switch. */
function ButtonGroup({
  title,
  items,
}: {
  title: string;
  items: { label: string; hint?: string; on: boolean; set: (on: boolean) => void }[];
}) {
  return (
    <div className="rounded-md border border-slate-200 p-3">
      <p className="mb-2 text-sm font-semibold text-slate-800">{title}</p>
      <div className="flex flex-col gap-2">
        {items.map((item) => (
          <div key={item.label}>
            <Toggle label={item.label} value={item.on} onChange={item.set} />
            {item.hint && <p className="ml-6 text-xs text-slate-400">{item.hint}</p>}
          </div>
        ))}
      </div>
    </div>
  );
}

/** Up to three name-and-text pairs (the city's places, the coffee steps). */
function PairFields({
  what,
  hint,
  items,
  onChange,
}: {
  what: string;
  hint: string;
  items: { title: string; text: string }[];
  onChange: (items: { title: string; text: string }[]) => void;
}) {
  return (
    <div className="flex flex-col gap-2">
      <p className="text-sm font-medium text-slate-700">{what}s</p>
      <p className="-mt-1 text-xs text-slate-400">{hint}</p>
      {items.map((item, i) => (
        <div key={i} className="grid gap-2 rounded-md border border-slate-200 p-2 sm:grid-cols-[minmax(0,1fr)_auto]">
          <Field
            label={`${what} ${i + 1}`}
            value={item.title}
            onChange={(v) => onChange(items.map((x, j) => (i === j ? { ...x, title: v.slice(0, 40) } : x)))}
          />
          <RowActions onRemove={() => onChange(items.filter((_, j) => j !== i))} />
          <div className="sm:col-span-2">
            <Field
              label="Text"
              value={item.text}
              onChange={(v) => onChange(items.map((x, j) => (i === j ? { ...x, text: v.slice(0, 160) } : x)))}
            />
          </div>
        </div>
      ))}
      {items.length < 3 && (
        <div>
          <Button type="button" variant="secondary" onClick={() => onChange([...items, { title: "", text: "" }])}>
            Add {what.toLowerCase()}
          </Button>
        </div>
      )}
    </div>
  );
}

function Field({
  label,
  value,
  onChange,
  hint,
  multiline,
  placeholder,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  hint?: string;
  multiline?: boolean;
  placeholder?: string;
}) {
  return (
    <label className="text-sm font-medium text-slate-700">
      {label}
      {multiline ? (
        <Textarea
          className="mt-1"
          rows={3}
          value={value}
          placeholder={placeholder}
          onChange={(e) => onChange(e.target.value)}
        />
      ) : (
        <Input className="mt-1" value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
      )}
      {hint && <p className="mt-1 text-xs font-normal text-slate-400">{hint}</p>}
    </label>
  );
}

function Toggle({ label, value, onChange }: { label: string; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex items-center gap-2 text-sm font-medium text-slate-700">
      <input type="checkbox" checked={value} onChange={(e) => onChange(e.target.checked)} />
      {label}
    </label>
  );
}

function ImagePicker({
  label,
  value,
  onChange,
  onError,
}: {
  label: string;
  value: string;
  onChange: (url: string) => void;
  onError: (msg: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <div className="text-sm font-medium text-slate-700">
      {label}
      <div className="mt-1 flex flex-wrap items-center gap-3">
        {value && <img src={value} alt="" className="h-14 w-14 rounded-md border border-slate-200 object-cover" />}
        <input
          type="file"
          accept="image/*"
          className="text-xs"
          onChange={async (e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (!file) return;
            setBusy(true);
            try {
              onChange(await uploadImage(file, "banner"));
            } catch (err) {
              onError(extractErrorMessage(err));
            } finally {
              setBusy(false);
            }
          }}
        />
        {busy && <span className="text-xs text-slate-400">Uploading...</span>}
        {value && (
          <button type="button" className="text-xs text-red-600" onClick={() => onChange("")}>
            Remove
          </button>
        )}
      </div>
    </div>
  );
}

function ColorField({
  label,
  value,
  onChange,
  fallbackHint,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  fallbackHint: string;
}) {
  return (
    <div className="text-sm font-medium text-slate-700">
      {label}
      <div className="mt-1 flex flex-wrap items-center gap-2">
        <input
          type="color"
          aria-label={`${label} colour`}
          // A native picker has no "unset", so an empty value shows the design's colour.
          value={value || "#ffffff"}
          onChange={(e) => onChange(e.target.value)}
          className="h-10 w-12 cursor-pointer rounded border border-slate-300 bg-white p-1"
        />
        <Input
          className="!w-32"
          value={value}
          placeholder="default"
          onChange={(e) => onChange(e.target.value.trim())}
        />
        {value && (
          <button type="button" className="text-xs font-semibold text-orange-700" onClick={() => onChange("")}>
            Use default
          </button>
        )}
      </div>
      <p className="mt-1 text-xs font-normal text-slate-400">{fallbackHint}</p>
    </div>
  );
}

/**
 * A story written as several paragraphs: each has its own box and can be moved or removed. They are saved as one text
 * with a blank line between them, which is also how the landing page splits it again.
 */
function ParagraphsField({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  const [paragraphs, setParagraphs] = useState<string[]>(() => {
    const parts = value.split(/\n+/).map((p) => p.trim()).filter(Boolean);
    return parts.length ? parts : [""];
  });
  function update(next: string[]) {
    setParagraphs(next);
    onChange(next.map((p) => p.trim()).filter(Boolean).join("\n\n"));
  }
  const move = "text-xs font-semibold text-slate-600 hover:text-slate-900 disabled:opacity-30";
  return (
    <div className="flex flex-col gap-2">
      <p className="text-sm font-medium text-slate-700">{label}</p>
      {paragraphs.map((text, i) => (
        <div key={i} className="flex flex-col gap-1 rounded-lg border border-slate-200 p-2">
          <Textarea
            aria-label={`${label}, paragraph ${i + 1}`}
            rows={3}
            value={text}
            placeholder={`Paragraph ${i + 1}`}
            onChange={(e) => update(paragraphs.map((p, j) => (j === i ? e.target.value : p)))}
          />
          <div className="flex items-center gap-4">
            <span className="text-xs text-slate-400">Paragraph {i + 1}</span>
            <button
              type="button"
              className={move}
              disabled={i === 0}
              onClick={() => {
                const next = [...paragraphs];
                [next[i - 1], next[i]] = [next[i], next[i - 1]];
                update(next);
              }}
            >
              Move up
            </button>
            <button
              type="button"
              className={move}
              disabled={i === paragraphs.length - 1}
              onClick={() => {
                const next = [...paragraphs];
                [next[i + 1], next[i]] = [next[i], next[i + 1]];
                update(next);
              }}
            >
              Move down
            </button>
            {paragraphs.length > 1 && (
              <button
                type="button"
                className="text-xs font-semibold text-red-600"
                onClick={() => update(paragraphs.filter((_, j) => j !== i))}
              >
                Remove
              </button>
            )}
          </div>
        </div>
      ))}
      <div>
        <Button type="button" variant="secondary" onClick={() => setParagraphs([...paragraphs, ""])}>
          Add paragraph
        </Button>
      </div>
    </div>
  );
}

interface LandingDish {
  _id: string;
  name: string;
  price: number;
  imageUrl: string;
  categoryName: string;
  shown: boolean;
}

/** Which dishes the landing page's menu shows: a switch for each active dish, with its picture. Saved as you switch. */
function LandingDishes({ canEdit }: { canEdit: boolean }) {
  const [dishes, setDishes] = useState<LandingDish[]>([]);
  const [search, setSearch] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    api
      .get<LandingDish[]>("/restaurant/landing-menu")
      .then((res) => setDishes(res.data))
      .catch((err) => setError(extractErrorMessage(err)))
      .finally(() => setLoaded(true));
  }, []);

  async function toggle(dish: LandingDish, show: boolean) {
    setError(null);
    setDishes((list) => list.map((d) => (d._id === dish._id ? { ...d, shown: show } : d)));
    try {
      await api.put(`/restaurant/landing-menu/${dish._id}`, { show });
    } catch (err) {
      setDishes((list) => list.map((d) => (d._id === dish._id ? { ...d, shown: !show } : d)));
      setError(extractErrorMessage(err));
    }
  }

  const term = search.trim().toLowerCase();
  const visible = dishes.filter((d) => !term || `${d.name} ${d.categoryName}`.toLowerCase().includes(term));
  const shownCount = dishes.filter((d) => d.shown).length;

  return (
    <div className="mt-4 border-t border-slate-100 pt-4">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-slate-900">Dishes on the landing page</h3>
          <p className="text-xs text-slate-500">
            {shownCount} of {dishes.length} shown, each with its picture. Switching a dish saves at once; the Save button
            below is for the texts.
          </p>
        </div>
        <Input
          className="!w-52"
          type="search"
          placeholder="Search dishes"
          aria-label="Search dishes"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>
      {error && <p className="mb-2 text-sm text-red-600">{error}</p>}
      {loaded && dishes.length === 0 && <p className="text-sm text-slate-400">No active dishes yet.</p>}
      <ul className="grid max-h-96 gap-2 overflow-y-auto sm:grid-cols-2">
        {visible.map((dish) => (
          <li
            key={dish._id}
            className={`flex items-center gap-3 rounded-lg border p-2 ${dish.shown ? "border-orange-200 bg-orange-50/40" : "border-slate-200"}`}
          >
            {dish.imageUrl ? (
              <img src={dish.imageUrl} alt="" className="h-12 w-12 shrink-0 rounded-md object-cover" loading="lazy" />
            ) : (
              <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-md bg-slate-100 text-lg text-slate-400">
                {dish.name.charAt(0).toUpperCase()}
              </span>
            )}
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium text-slate-800">{dish.name}</span>
              <span className="block truncate text-xs text-slate-500">
                {dish.categoryName && `${dish.categoryName} · `}₹{dish.price.toFixed(2)}
                {!dish.imageUrl && " · no picture"}
              </span>
            </span>
            <Toggle label="Show" value={dish.shown} onChange={(v) => canEdit && void toggle(dish, v)} />
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Where a menu link can go: the sections of the landing page, the order page, or any link of the owner's own. */
/** A hero button: a show switch, its text and where it goes (a place on the page, a page of the site or any https link). */
function HeroButtonFields({
  title,
  show,
  label,
  url,
  defaultUrl,
  onShow,
  onLabel,
  onUrl,
}: {
  title: string;
  show: boolean;
  label: string;
  url: string;
  defaultUrl: string;
  onShow: (v: boolean) => void;
  onLabel: (v: string) => void;
  onUrl: (v: string) => void;
}) {
  const value = url || defaultUrl;
  const known = LINK_TARGETS.some((t) => t.href === value);
  return (
    <div className={`flex flex-col gap-2 rounded-lg border border-slate-200 p-3 ${show ? "" : "bg-slate-50 opacity-70"}`}>
      <div className="flex items-center justify-between">
        <span className="text-sm font-semibold text-slate-800">{title}</span>
        <Toggle label="Show" value={show} onChange={onShow} />
      </div>
      <Field label="Text" value={label} onChange={onLabel} />
      <label className="flex flex-col gap-1 text-sm font-medium text-slate-700">
        Goes to
        <Select value={known ? value : "custom"} onChange={(e) => onUrl(e.target.value === "custom" ? "https://" : e.target.value)}>
          {LINK_TARGETS.map((t) => (
            <option key={t.href} value={t.href}>
              {t.label}
            </option>
          ))}
          <option value="custom">Another link...</option>
        </Select>
      </label>
      {!known && (
        <Field label="Link (https://... or /page)" value={url} onChange={onUrl} placeholder="https://" />
      )}
    </div>
  );
}

const LINK_TARGETS: { href: string; label: string }[] = [
  { href: "#serve", label: "What We Serve" },
  { href: "#menu", label: "Menu highlights" },
  { href: "/menu-card", label: "Menu card page" },
  { href: "#today-special", label: "Today's Specials" },
  { href: "#gallery", label: "Reels" },
  { href: "#story", label: "Our Story" },
  { href: "#team", label: "Our Team" },
  { href: "#reviews", label: "Reviews" },
  { href: "#awards", label: "Awards" },
  { href: "#locations", label: "Visit Us" },
  { href: "/order", label: "Order page" },
];

const STANDARD_NAV = [
  { label: "What We Serve", href: "#serve", visible: true },
  { label: "Menu", href: "#menu", visible: true },
  { label: "Our Story", href: "#story", visible: true },
  { label: "Visit Us", href: "#locations", visible: true },
];

type OutletItem = LandingContent["outlets"]["items"][number];
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/**
 * An outlet's opening hours: every day, or different times on Saturday and Sunday, and closed days. The website shows
 * them as in the design with an Open now / Opens at badge; the old free-text hours are used only while no times are set.
 */
function OpeningHoursFields({ outlet, onChange }: { outlet: OutletItem; onChange: (c: Partial<OutletItem>) => void }) {
  const closed = outlet.closedDays ?? [];
  const time = (label: string, value: string | undefined, key: keyof OutletItem) => (
    <label className="text-sm font-medium text-slate-700">
      {label}
      <Input className="mt-1" type="time" value={value ?? ""} onChange={(e) => onChange({ [key]: e.target.value } as Partial<OutletItem>)} />
    </label>
  );
  return (
    <div className="flex flex-col gap-3 rounded-md border border-slate-200 bg-slate-50/60 p-3">
      <p className="text-sm font-semibold text-slate-800">Opening hours</p>
      <div className="grid gap-2 sm:grid-cols-3">
        <Field
          label={outlet.weekendDifferent ? "Days (weekdays)" : "Days"}
          value={outlet.daysLabel ?? ""}
          placeholder={outlet.weekendDifferent ? "Monday to Friday" : "Everyday"}
          onChange={(v) => onChange({ daysLabel: v.slice(0, 40) })}
        />
        {time("Opens at", outlet.openTime, "openTime")}
        {time("Closes at", outlet.closeTime, "closeTime")}
      </div>
      <Toggle
        label="Different hours on Saturday and Sunday"
        value={!!outlet.weekendDifferent}
        onChange={(v) => onChange({ weekendDifferent: v })}
      />
      {outlet.weekendDifferent && (
        <div className="grid gap-2 sm:grid-cols-2">
          {time("Weekend opens at", outlet.weekendOpenTime, "weekendOpenTime")}
          {time("Weekend closes at", outlet.weekendCloseTime, "weekendCloseTime")}
        </div>
      )}
      <div>
        <p className="text-sm font-medium text-slate-700">Closed on</p>
        <div className="mt-1 flex flex-wrap gap-1.5">
          {WEEKDAYS.map((day, d) => {
            const on = closed.includes(d);
            return (
              <button
                key={day}
                type="button"
                aria-pressed={on}
                onClick={() => onChange({ closedDays: on ? closed.filter((x) => x !== d) : [...closed, d].sort() })}
                className={`min-h-[38px] min-w-[48px] rounded-md border px-2 text-sm font-semibold ${
                  on ? "border-red-500 bg-red-50 text-red-700" : "border-slate-300 bg-white text-slate-600 hover:bg-slate-50"
                }`}
              >
                {day}
              </button>
            );
          })}
        </div>
      </div>
      <p className="text-xs text-slate-500">
        A closing time earlier than the opening time runs past midnight (for example 6:00 pm to 1:00 am). The website
        shows Open now, Closes soon, Opens today at, or Opens tomorrow at, in the restaurant's time zone.
      </p>
      <Field
        label="Hours as text (only when no times are set)"
        value={outlet.hours}
        placeholder="Open daily · 7am - 10pm"
        onChange={(v) => onChange({ hours: v })}
      />
    </div>
  );
}

/** The list with the item at `from` moved to `to`. */
function moveItem<T>(list: T[], from: number, to: number): T[] {
  const next = [...list];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  return next;
}

/** A footer column: shown or not, and its heading (empty = the standard one). */
function FooterColumn({
  label,
  standard,
  value,
  onChange,
  hint,
}: {
  label: string;
  standard: string;
  value: { show: boolean; title: string } | undefined;
  onChange: (v: { show: boolean; title: string }) => void;
  hint?: string;
}) {
  const col = { show: value?.show !== false, title: value?.title ?? "" };
  return (
    <div className="flex flex-col gap-2 rounded-md border border-slate-200 p-3">
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm font-semibold text-slate-800">{label}</p>
        <Toggle label="Show" value={col.show} onChange={(show) => onChange({ ...col, show })} />
      </div>
      <Field
        label="Heading"
        value={col.title}
        placeholder={standard}
        hint={hint ?? `Leave empty for "${standard}".`}
        onChange={(title) => onChange({ ...col, title: title.slice(0, 30) })}
      />
    </div>
  );
}

function RowActions({
  onRemove,
  onUp,
  onDown,
}: {
  onRemove: () => void;
  onUp?: (() => void) | null;
  onDown?: (() => void) | null;
}) {
  const move = "text-xs font-semibold text-slate-600 hover:text-slate-900 disabled:opacity-30";
  return (
    <div className="flex items-center gap-4">
      {(onUp !== undefined || onDown !== undefined) && (
        <>
          <button type="button" className={move} disabled={!onUp} onClick={onUp ?? undefined}>
            Move up
          </button>
          <button type="button" className={move} disabled={!onDown} onClick={onDown ?? undefined}>
            Move down
          </button>
        </>
      )}
      <button type="button" className="text-xs font-semibold text-red-600" onClick={onRemove}>
        Remove
      </button>
    </div>
  );
}

export default function LandingPageEditor() {
  const [content, setContent] = useState<LandingContent | null>(null);
  const [bookingOn, setBookingOn] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const canEdit = useCanEdit("landing");

  const tourSteps: TourStep[] = useMemo(
    () => [
      {
        target: "landing-hero",
        title: "Hero banner",
        description: "The drawn top of the page: the words beside your name and the two buttons.",
      },
      {
        target: "landing-buttons",
        title: "Buttons",
        description: "Every button of the landing page by section, each with a Show switch.",
      },
      {
        target: "landing-scenes",
        title: "Drawn scenes",
        description: "The city, the tiffin table and the coffee filter: switch each on or off and change its words.",
      },
      {
        target: "landing-serve",
        title: "Meet the dishes",
        description: "The dishes introduced one at a time, each with its drawn film or your picture.",
      },
      {
        target: "landing-menu",
        title: "Menu highlights",
        description: "Shows dishes marked Bestseller under Food Items, with the wording you set here.",
      },
      {
        target: "landing-today-special",
        title: "Today's Specials",
        description: "Shows dishes marked Today's Special under Food Items, grouped by category.",
      },
      {
        target: "landing-reviews",
        title: "Reviews / feedback",
        description: "The guest feedback section: switch it, rename it and choose how many reviews show.",
      },
      { target: "landing-story", title: "Our Story", description: "Your restaurant's story section." },
      { target: "landing-outlets", title: "Outlets", description: "Your locations, each with an address and map link." },
      { target: "landing-reels", title: "Reels", description: "Embedded Instagram/video reels." },
      {
        target: "landing-cta",
        title: "Call-to-action band",
        description: "A banner inviting guests to order, book or follow you.",
      },
      { target: "landing-footer", title: "Footer", description: "Tagline and contact/social links shown in the footer." },
      ...(canEdit
        ? [
            {
              target: "landing-save",
              title: "Save",
              description: "Nothing here goes live until you save.",
            },
          ]
        : []),
    ],
    [canEdit]
  );
  usePageTour(tourSteps);

  useEffect(() => {
    api
      .get<LandingContent>("/restaurant/landing-content")
      .then((res) => setContent(res.data))
      .catch((err) => setError(extractErrorMessage(err)));
    // Whether table booking is on: the Book a table button only shows then.
    api
      .get<{ enabled: boolean }>("/bookings/public/settings")
      .then((res) => setBookingOn(!!res.data.enabled))
      .catch(() => setBookingOn(null));
  }, []);

  function patch<S extends Section>(section: S, changes: Partial<NonNullable<LandingContent[S]>>) {
    setContent((prev) => (prev ? { ...prev, [section]: { ...prev[section], ...changes } } : prev));
  }

  async function save() {
    if (!content) return;
    setError(null);
    setMessage(null);
    setSaving(true);
    try {
      const res = await api.put<LandingContent>("/restaurant/landing-content", content);
      setContent(res.data);
      setMessage("Landing page saved");
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  if (error && !content) return <ErrorText>{error}</ErrorText>;
  if (!content) return <p className="text-sm text-slate-500">Loading...</p>;

  const { hero, serve, menu, todaySpecial, story, outlets, reels, partnership, footer } = content;
  const nav = content.nav?.items ?? [];
  const bookButton = content.bookButton ?? { show: true, label: "Book a table", where: "both" as const };
  const seo = content.seo ?? { title: "", description: "", keywords: "", imageUrl: "", structuredData: true };
  const embeds = content.embed?.items ?? [];
  const scenes = { ...DEFAULT_SCENES, ...content.scenes };
  const buttons: LandingButtons = { ...DEFAULT_BUTTONS, ...content.buttons };
  const setButton = (key: keyof LandingButtons, on: boolean) => patch("buttons", { ...buttons, [key]: on });
  // "Book a table" is one setting with a place (top menu, under the headline or both); here it is two switches.
  const bookIn = (place: "menu" | "hero") =>
    bookButton.show !== false && (bookButton.where === "both" || bookButton.where === place);
  const setBookIn = (place: "menu" | "hero", on: boolean) => {
    const inMenu = place === "menu" ? on : bookIn("menu");
    const inHero = place === "hero" ? on : bookIn("hero");
    patch("bookButton", {
      ...bookButton,
      show: inMenu || inHero,
      where: inMenu && inHero ? "both" : inMenu ? "menu" : inHero ? "hero" : bookButton.where,
    });
  };
  function patchScene<K extends keyof Scenes>(key: K, changes: Partial<Scenes[K]>) {
    patch("scenes", { ...scenes, [key]: { ...scenes[key], ...changes } });
  }
  const menuCard = content.menuCard ?? { enabled: true, eyebrow: "Our Menu", title: "The menu card", lead: "", images: [] };
  const reviews = content.reviews ?? {
    enabled: true,
    eyebrow: "Testimonials",
    title: "What our guests say",
    lead: "",
    maxItems: 6,
    showGoogle: true,
  };

  return (
    <div className="mx-auto flex w-full max-w-7xl flex-col gap-5 sm:gap-6">
      <PageHeader
        title="Landing Page"
        description={
          <>
            Everything on your public page. Dishes, team, awards and reviews come from their own sections - this is the
            wording around them.
          </>
        }
      />

      <ErrorText>{error}</ErrorText>
      {message && <p className="text-sm font-medium text-emerald-700">{message}</p>}

      <div className="gap-6 xl:columns-2 [&>*]:mb-6 [&>*]:break-inside-avoid">
        <Card data-tour="landing-hero">
          <h2 className="mb-4 text-base font-semibold text-slate-900">Hero banner</h2>
          <p className="mb-3 rounded-md bg-slate-50 px-3 py-2 text-xs text-slate-500">
            The hero is drawn: banana leaves, two plates and a tumbler pouring coffee between the two halves of your
            restaurant name. Under the name on the left go the eyebrow, headline and subtitle below; the buttons go on the
            right.
          </p>
          <div className="flex flex-col gap-3">
            <div className="flex items-end gap-3">
              <div className="flex-1">
                <Field label="Eyebrow" value={hero.eyebrow} onChange={(v) => patch("hero", { eyebrow: v })} />
              </div>
              <Toggle
                label="Show"
                value={hero.showEyebrow !== false}
                onChange={(v) => patch("hero", { showEyebrow: v })}
              />
            </div>
            <div className="flex items-end gap-3">
              <div className="flex-1">
                <Field
                  label="Headline"
                  value={hero.headline}
                  onChange={(v) => patch("hero", { headline: v })}
                  hint="A short line under the name. Leave it empty (or the same as the name) to show just the name."
                />
              </div>
              <Toggle
                label="Show"
                value={hero.showHeadline !== false}
                onChange={(v) => patch("hero", { showHeadline: v })}
              />
            </div>
            <div className="flex items-end gap-3">
              <div className="flex-1">
                <Field
                  label="Subtitle"
                  multiline
                  value={hero.subtitle}
                  onChange={(v) => patch("hero", { subtitle: v })}
                />
              </div>
              <Toggle
                label="Show"
                value={hero.showSubtitle !== false}
                onChange={(v) => patch("hero", { showSubtitle: v })}
              />
            </div>
            <div className="grid gap-3 sm:grid-cols-3">
              <ColorField
                label="Eyebrow colour"
                value={hero.eyebrowColor || ""}
                onChange={(v) => patch("hero", { eyebrowColor: v })}
                fallbackHint="Default: butter yellow"
              />
              <ColorField
                label="Headline colour"
                value={hero.headlineColor || ""}
                onChange={(v) => patch("hero", { headlineColor: v })}
                fallbackHint="Default: cream"
              />
              <ColorField
                label="Subtitle colour"
                value={hero.subtitleColor || ""}
                onChange={(v) => patch("hero", { subtitleColor: v })}
                fallbackHint="Default: cream"
              />
            </div>
            <p className="rounded-md bg-slate-50 px-3 py-2 text-xs text-slate-500">
              The hero is dark green, so keep the colours light enough to read.
            </p>

            <div className="grid gap-3 sm:grid-cols-2">
              <HeroButtonFields
                title="Primary button"
                show={hero.primaryShow !== false}
                label={hero.primaryLabel}
                url={hero.primaryUrl ?? ""}
                defaultUrl="/order"
                onShow={(v) => patch("hero", { primaryShow: v })}
                onLabel={(v) => patch("hero", { primaryLabel: v })}
                onUrl={(v) => patch("hero", { primaryUrl: v })}
              />
              <HeroButtonFields
                title="Secondary button"
                show={hero.secondaryShow !== false}
                label={hero.secondaryLabel}
                url={hero.secondaryUrl ?? ""}
                defaultUrl="#menu"
                onShow={(v) => patch("hero", { secondaryShow: v })}
                onLabel={(v) => patch("hero", { secondaryLabel: v })}
                onUrl={(v) => patch("hero", { secondaryUrl: v })}
              />
            </div>
            <p className="text-xs text-slate-500">
              The main button is also the yellow button in the top menu. Hide it to remove both, or hide only the top
              menu one in the Buttons card.
            </p>
          </div>
        </Card>

        <Card data-tour="landing-book">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-base font-semibold text-slate-900">Book a table button</h2>
            <Toggle label="Show" value={bookButton.show !== false} onChange={(v) => patch("bookButton", { ...bookButton, show: v })} />
          </div>
          <div className="flex flex-col gap-3">
            <p className="text-sm text-slate-600">
              Guests tap it to ask for a table ahead of time on the booking page (<span className="font-mono">/book</span>), without
              signing in. Requests appear in Bookings as Pending.
            </p>
            {bookingOn === false && (
              <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900">
                Table booking is switched off, so the button is hidden. Turn it on in{" "}
                <a className="font-semibold underline" href="/admin/bookings">
                  Bookings → Settings
                </a>
                , where you also set how far ahead guests can book.
              </p>
            )}
            <div className="grid gap-3 sm:grid-cols-2">
              <Field
                label="Button text"
                value={bookButton.label}
                placeholder="Book a table"
                hint="Up to 30 characters"
                onChange={(v) => patch("bookButton", { ...bookButton, label: v.slice(0, 30) })}
              />
              <label className="text-sm font-medium text-slate-700">
                Where it shows
                <Select
                  className="mt-1"
                  value={bookButton.where}
                  onChange={(e) => patch("bookButton", { ...bookButton, where: e.target.value as "hero" | "menu" | "both" })}
                >
                  <option value="both">Under the headline and in the top menu</option>
                  <option value="hero">Under the headline only</option>
                  <option value="menu">In the top menu only</option>
                </Select>
              </label>
            </div>
          </div>
        </Card>

        <Card data-tour="landing-buttons">
          <h2 className="mb-1 text-base font-semibold text-slate-900">Buttons</h2>
          <p className="mb-4 text-xs text-slate-500">
            Every button on the landing page, by section. Switch one off to hide it; all are on until you change them.
            The play / pause button of Meet the dishes, Read more on long reviews and the phone menu button always show,
            so guests can still pause the moving pictures, read a whole review and open the menu.
          </p>
          <div className="grid gap-3 sm:grid-cols-2">
            <ButtonGroup
              title="Top menu"
              items={[
                {
                  label: `${hero.primaryLabel || "Order Now"} (yellow)`,
                  hint: "Shown only while the main button under the headline is on.",
                  on: buttons.navOrder,
                  set: (v) => setButton("navOrder", v),
                },
                {
                  label: bookButton.label || "Book a table",
                  hint: bookingOn === false ? "Table booking is off, so it does not show." : undefined,
                  on: bookIn("menu"),
                  set: (v) => setBookIn("menu", v),
                },
              ]}
            />
            <ButtonGroup
              title="Under the headline"
              items={[
                { label: hero.primaryLabel || "Order Now", on: hero.primaryShow !== false, set: (v) => patch("hero", { primaryShow: v }) },
                { label: hero.secondaryLabel || "Explore Menu", on: hero.secondaryShow !== false, set: (v) => patch("hero", { secondaryShow: v }) },
                {
                  label: bookButton.label || "Book a table",
                  hint: bookingOn === false ? "Table booking is off, so it does not show." : undefined,
                  on: bookIn("hero"),
                  set: (v) => setBookIn("hero", v),
                },
              ]}
            />
            <ButtonGroup
              title="Tiffin on the table"
              items={[{ label: scenes.tiffin.buttonLabel || "Choose your plates", on: buttons.tiffinButton, set: (v) => setButton("tiffinButton", v) }]}
            />
            <ButtonGroup
              title="Crowd favourites"
              items={[
                { label: menu.ctaLabel || "See the full menu", on: menu.showCta !== false, set: (v) => patch("menu", { showCta: v }) },
                {
                  label: "View the menu card",
                  hint: "Shown when there are menu card photos.",
                  on: menu.showCardButton !== false,
                  set: (v) => patch("menu", { showCardButton: v }),
                },
              ]}
            />
            <ButtonGroup
              title="Reels"
              items={[
                { label: reels.followLabel || "Follow", hint: "On the Instagram page card.", on: buttons.reelsFollow, set: (v) => setButton("reelsFollow", v) },
                { label: "Follow us on Instagram", hint: "Above Latest posts.", on: buttons.postsFollow, set: (v) => setButton("postsFollow", v) },
                { label: "Play button on each reel", on: buttons.reelPlay, set: (v) => setButton("reelPlay", v) },
              ]}
            />
            <ButtonGroup
              title="What guests say"
              items={[
                {
                  label: "Previous / next arrows",
                  hint: "Guests can still swipe or scroll through the reviews.",
                  on: buttons.reviewArrows,
                  set: (v) => setButton("reviewArrows", v),
                },
              ]}
            />
            <ButtonGroup
              title="Order band"
              items={[{ label: partnership.ctaLabel || "Start Ordering", on: buttons.bandButton, set: (v) => setButton("bandButton", v) }]}
            />
            <ButtonGroup
              title="Find us"
              items={[
                { label: "Get directions", on: buttons.directions, set: (v) => setButton("directions", v) },
                { label: "See the menu", on: buttons.outletMenu, set: (v) => setButton("outletMenu", v) },
                { label: "Start ordering", hint: "On the Order from your table card.", on: buttons.orderCardButton, set: (v) => setButton("orderCardButton", v) },
              ]}
            />
          </div>
        </Card>

        <Card data-tour="landing-scenes">
          <h2 className="mb-1 text-base font-semibold text-slate-900">Drawn scenes</h2>
          <p className="mb-4 text-xs text-slate-500">
            Three drawn sections: the city (after the hero), the tiffin table (after it) and the coffee filter (after
            the reels). Switch each on or off and change its words; the drawings stay as they are.
          </p>
          <div className="flex flex-col gap-5">
            <div className="flex flex-col gap-3 rounded-lg border border-slate-200 p-3">
              <div className="flex items-center justify-between">
                <p className="text-sm font-semibold text-slate-800">The city (Jaipur)</p>
                <Toggle label="Show" value={scenes.jaipur.enabled} onChange={(v) => patchScene("jaipur", { enabled: v })} />
              </div>
              <Field label="Title" value={scenes.jaipur.title} onChange={(v) => patchScene("jaipur", { title: v })} />
              <Field label="Text" multiline value={scenes.jaipur.text} onChange={(v) => patchScene("jaipur", { text: v })} />
              <PairFields
                what="Place"
                hint="Up to 3, shown under the drawing (on phones only their names show)."
                items={scenes.jaipur.places}
                onChange={(places) => patchScene("jaipur", { places })}
              />
            </div>
            <div className="flex flex-col gap-3 rounded-lg border border-slate-200 p-3">
              <div className="flex items-center justify-between">
                <p className="text-sm font-semibold text-slate-800">The tiffin table</p>
                <Toggle label="Show" value={scenes.tiffin.enabled} onChange={(v) => patchScene("tiffin", { enabled: v })} />
              </div>
              <Field label="Title" value={scenes.tiffin.title} onChange={(v) => patchScene("tiffin", { title: v })} />
              <Field label="Text" multiline value={scenes.tiffin.text} onChange={(v) => patchScene("tiffin", { text: v })} />
              <Field
                label="Button text"
                value={scenes.tiffin.buttonLabel}
                hint="Goes to the menu. Leave empty for no button."
                onChange={(v) => patchScene("tiffin", { buttonLabel: v.slice(0, 30) })}
              />
            </div>
            <div className="flex flex-col gap-3 rounded-lg border border-slate-200 p-3">
              <div className="flex items-center justify-between">
                <p className="text-sm font-semibold text-slate-800">The coffee filter</p>
                <Toggle label="Show" value={scenes.kaffi.enabled} onChange={(v) => patchScene("kaffi", { enabled: v })} />
              </div>
              <Field label="Title" value={scenes.kaffi.title} onChange={(v) => patchScene("kaffi", { title: v })} />
              <Field label="Text" multiline value={scenes.kaffi.text} onChange={(v) => patchScene("kaffi", { text: v })} />
              <PairFields
                what="Step"
                hint="Up to 3, side by side under the text."
                items={scenes.kaffi.steps}
                onChange={(steps) => patchScene("kaffi", { steps })}
              />
            </div>
          </div>
        </Card>

        <Card data-tour="landing-serve">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-base font-semibold text-slate-900">Meet the dishes (What We Serve)</h2>
            <Toggle label="Show" value={serve.enabled} onChange={(v) => patch("serve", { enabled: v })} />
          </div>
          <p className="mb-3 text-xs text-slate-500">
            One dish at a time, with its description. A dish whose name has dosa, kaffi or coffee, idli, vada, tatte idli
            or Milo plays its own drawn film; any other dish shows the picture you add. Switch a dish off to keep it saved
            but off the website, and use Move up / Move down for the order. Leave the list empty to show the six drawn
            dishes.
          </p>
          <div className="flex flex-col gap-3">
            <Field label="Title" value={serve.title} placeholder="Meet the dishes" onChange={(v) => patch("serve", { title: v })} />
            <Field label="Intro" multiline value={serve.lead} onChange={(v) => patch("serve", { lead: v })} />
            <Field label="Hint under the list" value={serve.hint} onChange={(v) => patch("serve", { hint: v })} />

            <div className="flex flex-col gap-3">
              {serve.items.map((item, i) => (
                <div
                  key={i}
                  className={`flex flex-col gap-2 rounded-lg border border-slate-200 p-3 ${item.hidden ? "bg-slate-50 opacity-75" : ""}`}
                >
                  <div className="flex items-center justify-between gap-3">
                    <p className="text-sm font-semibold text-slate-800">
                      Dish {i + 1}
                      {item.hidden && <span className="ml-2 text-xs font-medium text-slate-500">Hidden on the website</span>}
                    </p>
                    <Toggle
                      label="Show"
                      value={!item.hidden}
                      onChange={(v) =>
                        patch("serve", { items: serve.items.map((x, j) => (i === j ? { ...x, hidden: !v } : x)) })
                      }
                    />
                  </div>
                  <Field
                    label="Name"
                    value={item.title}
                    onChange={(v) =>
                      patch("serve", { items: serve.items.map((x, j) => (i === j ? { ...x, title: v } : x)) })
                    }
                  />
                  <Field
                    label="Description"
                    multiline
                    value={item.text}
                    onChange={(v) =>
                      patch("serve", { items: serve.items.map((x, j) => (i === j ? { ...x, text: v } : x)) })
                    }
                  />
                  <ImagePicker
                    label="Picture (for a dish without a drawn film)"
                    value={item.imageUrl}
                    onError={setError}
                    onChange={(url) =>
                      patch("serve", { items: serve.items.map((x, j) => (i === j ? { ...x, imageUrl: url } : x)) })
                    }
                  />
                  <RowActions
                    onRemove={() => patch("serve", { items: serve.items.filter((_, j) => j !== i) })}
                    onUp={i > 0 ? () => patch("serve", { items: moveItem(serve.items, i, i - 1) }) : null}
                    onDown={
                      i < serve.items.length - 1 ? () => patch("serve", { items: moveItem(serve.items, i, i + 1) }) : null
                    }
                  />
                </div>
              ))}
              <Button
                type="button"
                variant="secondary"
                onClick={() =>
                  patch("serve", { items: [...serve.items, { title: "", text: "", imageUrl: "", hidden: false }] })
                }
              >
                Add dish
              </Button>
            </div>
          </div>
        </Card>

        <Card data-tour="landing-menu">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-base font-semibold text-slate-900">Menu highlights</h2>
            <Toggle label="Show" value={menu.enabled} onChange={(v) => patch("menu", { enabled: v })} />
          </div>
          <p className="mb-3 text-xs text-slate-500">
            Pick the dishes below; each shows with its picture. Until you choose, the dishes marked{" "}
            <strong>Bestseller</strong> under Food Items are used.
          </p>
          <div className="flex flex-col gap-3">
            <Field label="Eyebrow" value={menu.eyebrow} onChange={(v) => patch("menu", { eyebrow: v })} />
            <Field label="Title" value={menu.title} onChange={(v) => patch("menu", { title: v })} />
            <Field label="Intro" multiline value={menu.lead} onChange={(v) => patch("menu", { lead: v })} />
            <div className="flex flex-col gap-1 rounded-lg border border-slate-200 p-3">
              <Toggle
                label="Show prices on the dish cards"
                value={menu.showPrices !== false}
                onChange={(v) => patch("menu", { showPrices: v })}
              />
              <p className="text-xs text-slate-500">
                For Best sellers and Today&apos;s specials on the landing page only. The ordering page, POS and invoices
                always show prices.
              </p>
            </div>
            <div className="flex flex-col gap-2 rounded-lg border border-slate-200 p-3">
              <Toggle
                label="Show the order button"
                value={menu.showCta !== false}
                onChange={(v) => patch("menu", { showCta: v })}
              />
              {menu.showCta !== false && (
                <Field label="Button label" value={menu.ctaLabel} onChange={(v) => patch("menu", { ctaLabel: v })} />
              )}
              <Toggle
                label="Show the View the menu card button (when there are menu card photos)"
                value={menu.showCardButton !== false}
                onChange={(v) => patch("menu", { showCardButton: v })}
              />
            </div>
          </div>
          <LandingDishes canEdit={canEdit} />
        </Card>

        <Card data-tour="landing-menu-card">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-base font-semibold text-slate-900">Menu card page</h2>
            <Toggle label="Show" value={menuCard.enabled} onChange={(v) => patch("menuCard", { enabled: v })} />
          </div>
          <p className="mb-3 text-xs text-slate-500">
            Upload photos of your printed menu card, one for each page. They are not on the landing page itself: guests
            see them on their own page, <strong>/menu-card</strong>, and tap one to enlarge it. The landing page's menu
            section gets a <strong>View the menu card</strong> button, and you can add a link to it under Navigation menu.{" "}
            <a className="font-medium text-orange-700 hover:underline" href="/menu-card" target="_blank" rel="noopener">
              Open the page
            </a>
          </p>
          <div className="flex flex-col gap-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Eyebrow" value={menuCard.eyebrow} onChange={(v) => patch("menuCard", { eyebrow: v })} />
              <Field label="Title" value={menuCard.title} onChange={(v) => patch("menuCard", { title: v })} />
            </div>
            <Field label="Intro" multiline value={menuCard.lead} onChange={(v) => patch("menuCard", { lead: v })} />
            {menuCard.images.map((photo, i) => {
              const upd = (changes: Partial<typeof photo>) =>
                patch("menuCard", { images: menuCard.images.map((x, j) => (i === j ? { ...x, ...changes } : x)) });
              const swap = (to: number) => {
                const images = [...menuCard.images];
                [images[i], images[to]] = [images[to], images[i]];
                patch("menuCard", { images });
              };
              return (
                <div key={i} className="flex flex-col gap-2 rounded-lg border border-slate-200 p-3">
                  <ImagePicker
                    label={`Page ${i + 1}`}
                    value={photo.imageUrl}
                    onChange={(url) => upd({ imageUrl: url })}
                    onError={setError}
                  />
                  <Field label="Caption (optional)" value={photo.caption} onChange={(v) => upd({ caption: v })} />
                  <RowActions
                    onRemove={() => patch("menuCard", { images: menuCard.images.filter((_, j) => j !== i) })}
                    onUp={i > 0 ? () => swap(i - 1) : null}
                    onDown={i < menuCard.images.length - 1 ? () => swap(i + 1) : null}
                  />
                </div>
              );
            })}
            <Button
              type="button"
              variant="secondary"
              onClick={() => patch("menuCard", { images: [...menuCard.images, { imageUrl: "", caption: "" }] })}
            >
              Add a page
            </Button>
          </div>
        </Card>

        <Card data-tour="landing-seo">
          <h2 className="mb-1 text-base font-semibold text-slate-900">Google search (SEO)</h2>
          <p className="mb-3 text-xs text-slate-500">
            What Google and WhatsApp or Facebook previews show for your website. Write the title and description the way a
            guest would search for you, for example "Pure veg restaurant in Bengaluru". Keywords are separated by commas.
          </p>
          <div className="flex flex-col gap-3">
            <Field
              label="Page title"
              value={seo.title}
              hint={`${seo.title.length}/70 - Google shows about the first 60 characters.`}
              onChange={(v) => patch("seo", { title: v.slice(0, 70) })}
            />
            <Field
              label="Description"
              multiline
              value={seo.description}
              hint={`${seo.description.length}/300 - Google shows about the first 155 characters.`}
              onChange={(v) => patch("seo", { description: v.slice(0, 300) })}
            />
            <Field
              label="Keywords"
              multiline
              value={seo.keywords}
              placeholder="pure veg restaurant, family restaurant, filter coffee, breakfast near me"
              onChange={(v) => patch("seo", { keywords: v.slice(0, 500) })}
            />
            <ImagePicker
              label="Picture shown when the link is shared"
              value={seo.imageUrl}
              onChange={(v) => patch("seo", { imageUrl: v })}
              onError={setError}
            />
            <Toggle
              label="Also tell Google this is a restaurant (name, address and picture)"
              value={seo.structuredData !== false}
              onChange={(v) => patch("seo", { structuredData: v })}
            />
          </div>
        </Card>

        <Card data-tour="landing-embed">
          <h2 className="mb-1 text-base font-semibold text-slate-900">HTML embed codes</h2>
          <p className="mb-3 text-xs text-slate-500">
            Paste code from another service: a Google Map, a booking or review widget, a video, Google Analytics, or a Google
            Search Console verification tag. <strong>In the page</strong> shows it as a block above the footer,{" "}
            <strong>In the page head</strong> is for analytics and verification tags, and <strong>End of the page</strong> is
            for chat or pop-up widgets. Only paste code you trust: it runs on your website.
          </p>
          <div className="flex flex-col gap-3">
            {embeds.map((item, i) => {
              const upd = (changes: Partial<typeof item>) =>
                patch("embed", { items: embeds.map((x, j) => (i === j ? { ...x, ...changes } : x)) });
              return (
                <div
                  key={i}
                  className={`flex flex-col gap-2 rounded-lg border border-slate-200 p-3 ${item.visible ? "" : "bg-slate-50 opacity-70"}`}
                >
                  <div className="grid gap-2 sm:grid-cols-2">
                    <Field label="Name (only you see it)" value={item.name} onChange={(v) => upd({ name: v })} />
                    <label className="flex flex-col gap-1 text-sm font-medium text-slate-700">
                      Where
                      <Select
                        value={item.position}
                        onChange={(e) => upd({ position: e.target.value as typeof item.position })}
                      >
                        <option value="page">In the page (above the footer)</option>
                        <option value="head">In the page head (analytics, verification)</option>
                        <option value="end">End of the page (widgets)</option>
                      </Select>
                    </label>
                  </div>
                  <label className="flex flex-col gap-1 text-sm font-medium text-slate-700">
                    HTML code
                    <Textarea
                      rows={6}
                      className="font-mono text-xs"
                      spellCheck={false}
                      value={item.code}
                      maxLength={20000}
                      placeholder={'<iframe src="https://www.google.com/maps/embed?..." width="100%" height="380" loading="lazy"></iframe>'}
                      onChange={(e) => upd({ code: e.target.value })}
                    />
                  </label>
                  <div className="flex items-center justify-between">
                    <Toggle label="Show" value={item.visible} onChange={(v) => upd({ visible: v })} />
                    <Button
                      type="button"
                      variant="ghost"
                      onClick={() => patch("embed", { items: embeds.filter((_, j) => j !== i) })}
                    >
                      Remove
                    </Button>
                  </div>
                </div>
              );
            })}
            <div>
              <Button
                type="button"
                variant="secondary"
                disabled={embeds.length >= 10}
                onClick={() => patch("embed", { items: [...embeds, { name: "", code: "", position: "page", visible: true }] })}
              >
                Add an embed code
              </Button>
            </div>
          </div>
        </Card>

        <Card data-tour="landing-nav">
          <h2 className="mb-1 text-base font-semibold text-slate-900">Navigation menu</h2>
          <p className="mb-3 text-xs text-slate-500">
            The links at the top of the landing page and under Quick Links in the footer. Rename them, hide or reorder
            them, point one at a section, the order page or any web address.
          </p>
          {nav.length === 0 ? (
            <div className="flex flex-wrap items-center gap-3">
              <p className="text-sm text-slate-600">Using the standard menu: What We Serve, Menu, Our Story, Visit Us.</p>
              <Button type="button" variant="secondary" onClick={() => patch("nav", { items: STANDARD_NAV })}>
                Customize the menu
              </Button>
            </div>
          ) : (
            <div className="flex flex-col gap-3">
              {nav.map((link, i) => {
                const upd = (changes: Partial<typeof link>) =>
                  patch("nav", { items: nav.map((x, j) => (i === j ? { ...x, ...changes } : x)) });
                const swap = (to: number) => {
                  const items = [...nav];
                  [items[i], items[to]] = [items[to], items[i]];
                  patch("nav", { items });
                };
                const known = LINK_TARGETS.some((t) => t.href === link.href);
                return (
                  <div
                    key={i}
                    className={`flex flex-col gap-2 rounded-lg border border-slate-200 p-3 ${link.visible ? "" : "bg-slate-50 opacity-70"}`}
                  >
                    <div className="grid gap-2 sm:grid-cols-2">
                      <Field label="Name" value={link.label} onChange={(v) => upd({ label: v })} />
                      <label className="text-sm font-medium text-slate-700">
                        Goes to
                        <Select
                          className="mt-1"
                          value={known ? link.href : "custom"}
                          onChange={(e) => upd({ href: e.target.value === "custom" ? "https://" : e.target.value })}
                        >
                          {LINK_TARGETS.map((t) => (
                            <option key={t.href} value={t.href}>
                              {t.label}
                            </option>
                          ))}
                          <option value="custom">Another link...</option>
                        </Select>
                      </label>
                    </div>
                    {!known && (
                      <Field
                        label="Link"
                        value={link.href}
                        placeholder="https://..."
                        onChange={(v) => upd({ href: v })}
                      />
                    )}
                    <Toggle label="Show this link" value={link.visible} onChange={(v) => upd({ visible: v })} />
                    <RowActions
                      onRemove={() => patch("nav", { items: nav.filter((_, j) => j !== i) })}
                      onUp={i > 0 ? () => swap(i - 1) : null}
                      onDown={i < nav.length - 1 ? () => swap(i + 1) : null}
                    />
                  </div>
                );
              })}
              <div className="flex flex-wrap gap-3">
                <Button
                  type="button"
                  variant="secondary"
                  disabled={nav.length >= 12}
                  onClick={() => patch("nav", { items: [...nav, { label: "", href: "#menu-card", visible: true }] })}
                >
                  Add a link
                </Button>
                <Button type="button" variant="ghost" onClick={() => patch("nav", { items: [] })}>
                  Back to the standard menu
                </Button>
              </div>
            </div>
          )}
        </Card>

        <Card data-tour="landing-today-special">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-base font-semibold text-slate-900">Today's Specials</h2>
            <Toggle label="Show" value={todaySpecial.enabled} onChange={(v) => patch("todaySpecial", { enabled: v })} />
          </div>
          <p className="mb-3 text-xs text-slate-500">
            The dishes listed here are the ones marked <strong>Today's Special</strong> under Food Items, grouped by
            their menu category.
          </p>
          <div className="flex flex-col gap-3">
            <Field label="Eyebrow" value={todaySpecial.eyebrow} onChange={(v) => patch("todaySpecial", { eyebrow: v })} />
            <Field label="Title" value={todaySpecial.title} onChange={(v) => patch("todaySpecial", { title: v })} />
            <Field label="Intro" multiline value={todaySpecial.lead} onChange={(v) => patch("todaySpecial", { lead: v })} />
          </div>
        </Card>

        <Card data-tour="landing-reviews">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-base font-semibold text-slate-900">Reviews / feedback</h2>
            <Toggle label="Show" value={reviews.enabled} onChange={(v) => patch("reviews", { enabled: v })} />
          </div>
          <p className="mb-3 text-xs text-slate-500">
            Shows the feedback you marked <strong>Show on website</strong> under Feedback: guests' own (table and feedback
            QR) and, if you like, Google reviews. The section stays hidden until at least one review is shown.
          </p>
          <div className="flex flex-col gap-3">
            <Field label="Eyebrow" value={reviews.eyebrow} onChange={(v) => patch("reviews", { eyebrow: v })} />
            <Field label="Title" value={reviews.title} onChange={(v) => patch("reviews", { title: v })} />
            <Field label="Intro" multiline value={reviews.lead} onChange={(v) => patch("reviews", { lead: v })} />
            <div className="grid gap-3 sm:grid-cols-2">
              <p className="text-xs text-slate-500">
                Every review you have set to show appears, in one row that visitors scroll or step through with the arrow
                buttons. Hide the ones you do not want under Feedback.
              </p>
              <div className="flex items-end">
                <Toggle
                  label="Include Google reviews"
                  value={reviews.showGoogle}
                  onChange={(v) => patch("reviews", { showGoogle: v })}
                />
              </div>
            </div>
          </div>
        </Card>

        <Card data-tour="landing-story">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-base font-semibold text-slate-900">Our Story</h2>
            <Toggle label="Show" value={story.enabled} onChange={(v) => patch("story", { enabled: v })} />
          </div>
          <div className="flex flex-col gap-3">
            <Field label="Eyebrow" value={story.eyebrow} onChange={(v) => patch("story", { eyebrow: v })} />
            <Field label="Title" value={story.title} onChange={(v) => patch("story", { title: v })} />
            <ParagraphsField label="Story" value={story.text} onChange={(v) => patch("story", { text: v })} />
            <Field label="Pull quote" multiline value={story.quote} onChange={(v) => patch("story", { quote: v })} />
            <Field
              label="Quote attribution"
              value={story.quoteCite}
              onChange={(v) => patch("story", { quoteCite: v })}
            />
            <ImagePicker
              label="Photo"
              value={story.imageUrl}
              onError={setError}
              onChange={(url) => patch("story", { imageUrl: url })}
            />
            <Field label="Photo caption" value={story.caption} onChange={(v) => patch("story", { caption: v })} />
          </div>
        </Card>

        <Card data-tour="landing-outlets">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-base font-semibold text-slate-900">Outlets</h2>
            <Toggle label="Show" value={outlets.enabled} onChange={(v) => patch("outlets", { enabled: v })} />
          </div>
          <div className="flex flex-col gap-3">
            <Field label="Eyebrow" value={outlets.eyebrow} onChange={(v) => patch("outlets", { eyebrow: v })} />
            <Field label="Title" value={outlets.title} onChange={(v) => patch("outlets", { title: v })} />

            {outlets.items.map((o, i) => {
              const upd = (changes: Partial<typeof o>) =>
                patch("outlets", { items: outlets.items.map((x, j) => (i === j ? { ...x, ...changes } : x)) });
              const swap = (to: number) => {
                const items = [...outlets.items];
                [items[i], items[to]] = [items[to], items[i]];
                patch("outlets", { items });
              };
              return (
                <div
                  key={i}
                  className={`flex flex-col gap-2 rounded-lg border border-slate-200 p-3 ${o.hidden ? "bg-slate-50 opacity-70" : ""}`}
                >
                  <Toggle label="Show this card on the page" value={!o.hidden} onChange={(v) => upd({ hidden: !v })} />
                  <div className="grid gap-2 sm:grid-cols-2">
                    <Field label="City" value={o.city} onChange={(v) => upd({ city: v })} />
                    <Field label="Area" value={o.area} onChange={(v) => upd({ area: v })} />
                  </div>
                  <Field label="Address" multiline value={o.address} onChange={(v) => upd({ address: v })} />
                  <OpeningHoursFields outlet={o} onChange={upd} />
                  <Field
                    label="Map link"
                    value={o.mapUrl}
                    onChange={(v) => upd({ mapUrl: v })}
                    placeholder="https://maps.google.com/..."
                    hint="For Get directions, and for the map when there is no embed code."
                  />
                  <Field
                    label="Map embed code (most exact)"
                    multiline
                    value={o.mapEmbed ?? ""}
                    onChange={(v) => upd({ mapEmbed: v })}
                    placeholder='<iframe src="https://www.google.com/maps/embed?pb=..."></iframe>'
                    hint="In Google Maps open your restaurant, then Share, Embed a map, Copy HTML, and paste it here."
                  />
                  <p className="text-xs text-slate-500">
                    Map on the website:{" "}
                    <strong className="font-semibold text-slate-700">
                      {o.mapSource === "embed"
                        ? "from your embed code"
                        : o.mapSource === "link"
                          ? "from the map link"
                          : o.mapSource === "address"
                            ? "from the address"
                            : "not set yet (a drawn map shows)"}
                    </strong>
                    . Updated when you save.
                  </p>
                  <Toggle label="Coming soon" value={o.comingSoon} onChange={(v) => upd({ comingSoon: v })} />
                  <RowActions
                    onRemove={() => patch("outlets", { items: outlets.items.filter((_, j) => j !== i) })}
                    onUp={i > 0 ? () => swap(i - 1) : null}
                    onDown={i < outlets.items.length - 1 ? () => swap(i + 1) : null}
                  />
                </div>
              );
            })}
            <Button
              type="button"
              variant="secondary"
              onClick={() =>
                patch("outlets", {
                  items: [
                    ...outlets.items,
                    { city: "", area: "", address: "", hours: "", mapUrl: "", comingSoon: false, hidden: false },
                  ],
                })
              }
            >
              Add outlet
            </Button>

            <div className="flex flex-col gap-2 rounded-lg border border-slate-200 p-3">
              <Toggle
                label="Show the order-from-your-table card"
                value={outlets.showOrderCard !== false}
                onChange={(v) => patch("outlets", { showOrderCard: v })}
              />
              {outlets.showOrderCard !== false && (
                <>
                  <div className="grid gap-2 sm:grid-cols-2">
                    <Field
                      label="Small heading"
                      value={outlets.orderCardEyebrow ?? ""}
                      onChange={(v) => patch("outlets", { orderCardEyebrow: v })}
                    />
                    <Field
                      label="Title"
                      value={outlets.orderCardTitle ?? ""}
                      onChange={(v) => patch("outlets", { orderCardTitle: v })}
                    />
                  </div>
                  <Field
                    label="Text"
                    multiline
                    value={outlets.orderCardText ?? ""}
                    onChange={(v) => patch("outlets", { orderCardText: v })}
                  />
                </>
              )}
            </div>
          </div>
        </Card>

        <Card data-tour="landing-reels">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-base font-semibold text-slate-900">Reels</h2>
            <Toggle label="Show" value={reels.enabled} onChange={(v) => patch("reels", { enabled: v })} />
          </div>
          <p className="mb-3 text-xs text-slate-500">Off by default - turn it on once you have clips to link to.</p>
          <div className="flex flex-col gap-3">
            <InstagramReelsPanel canEdit={canEdit} />
            <Field label="Title" value={reels.title} onChange={(v) => patch("reels", { title: v })} />
            <Field label="Intro" multiline value={reels.lead} onChange={(v) => patch("reels", { lead: v })} />
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Follow link" value={reels.followUrl} onChange={(v) => patch("reels", { followUrl: v })} />
              <Field
                label="Follow button label"
                value={reels.followLabel}
                onChange={(v) => patch("reels", { followLabel: v })}
              />
            </div>

            {reels.items.map((r, i) => {
              const upd = (changes: Partial<typeof r>) =>
                patch("reels", { items: reels.items.map((x, j) => (i === j ? { ...x, ...changes } : x)) });
              return (
                <div key={i} className="flex flex-col gap-2 rounded-lg border border-slate-200 p-3">
                  <Field label={`Reel ${i + 1} caption`} value={r.caption} onChange={(v) => upd({ caption: v })} />
                  <Field
                    label="Link"
                    value={r.url}
                    onChange={(v) => upd({ url: v })}
                    placeholder="https://instagram.com/..."
                  />
                  <ImagePicker
                    label="Thumbnail"
                    value={r.imageUrl}
                    onError={setError}
                    onChange={(url) => upd({ imageUrl: url })}
                  />
                  <RowActions onRemove={() => patch("reels", { items: reels.items.filter((_, j) => j !== i) })} />
                </div>
              );
            })}
            <Button
              type="button"
              variant="secondary"
              onClick={() => patch("reels", { items: [...reels.items, { caption: "", url: "", imageUrl: "" }] })}
            >
              Add reel
            </Button>
          </div>
        </Card>

        <Card data-tour="landing-cta">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-base font-semibold text-slate-900">Call-to-action band</h2>
            <Toggle label="Show" value={partnership.enabled} onChange={(v) => patch("partnership", { enabled: v })} />
          </div>
          <div className="flex flex-col gap-3">
            <Field label="Title" value={partnership.title} onChange={(v) => patch("partnership", { title: v })} />
            <Field
              label="Text"
              multiline
              value={partnership.text}
              onChange={(v) => patch("partnership", { text: v })}
            />
            <div className="grid gap-3 sm:grid-cols-2">
              <Field
                label="Button label"
                value={partnership.ctaLabel}
                onChange={(v) => patch("partnership", { ctaLabel: v })}
              />
              <Field
                label="Button link"
                value={partnership.ctaUrl}
                onChange={(v) => patch("partnership", { ctaUrl: v })}
                hint="Leave blank to send guests to the ordering page."
              />
            </div>
          </div>
        </Card>

        <Card data-tour="landing-footer">
          <h2 className="mb-4 text-base font-semibold text-slate-900">Footer</h2>
          <div className="flex flex-col gap-3">
            <Toggle label="Show the logo" value={footer.showLogo !== false} onChange={(v) => patch("footer", { showLogo: v })} />
            <Toggle
              label="Show the Order from your table card (Find us)"
              value={outlets.showOrderCard !== false}
              onChange={(v) => patch("outlets", { showOrderCard: v })}
            />
            <Field label="Tagline (press Enter for a new line)" multiline value={footer.tagline} onChange={(v) => patch("footer", { tagline: v })} />

            <p className="mt-2 text-sm font-medium text-slate-700">Columns</p>
            <div className="grid gap-3 sm:grid-cols-2">
              <FooterColumn
                label="Page links"
                standard="Explore"
                value={footer.explore}
                hint='The links of the top menu. Leave the heading empty for "Explore".'
                onChange={(v) => patch("footer", { explore: v })}
              />
              <FooterColumn
                label="Contact links"
                standard="Talk to us"
                value={footer.contact}
                hint='The contact links below (or the address). Leave empty for "Talk to us".'
                onChange={(v) => patch("footer", { contact: v })}
              />
              <FooterColumn
                label="Social links"
                standard="Follow us"
                value={footer.social}
                hint='The social links below. Leave empty for "Follow us".'
                onChange={(v) => patch("footer", { social: v })}
              />
              <FooterColumn
                label="Order link"
                standard="Order"
                value={footer.order}
                hint='A Start your order link, shown only while there are no social links. Leave empty for "Order".'
                onChange={(v) => patch("footer", { order: v })}
              />
              <FooterColumn
                label="Good to know"
                standard="Good to know"
                value={footer.info}
                hint="Shown when it has lines (added below)."
                onChange={(v) => patch("footer", { info: { ...(footer.info ?? { lines: [] }), ...v } })}
              />
            </div>

            <p className="mt-2 text-sm font-medium text-slate-700">Good to know lines</p>
            <p className="-mt-2 text-xs text-slate-400">For example Service: dine-in, takeaway · Payment: UPI, cards, cash · Parking: … · Food: pure veg. Up to 6.</p>
            {(footer.info?.lines ?? []).map((line, i) => {
              const lines = footer.info?.lines ?? [];
              const info = { show: footer.info?.show !== false, title: footer.info?.title ?? "", lines };
              const setLines = (next: typeof lines) => patch("footer", { info: { ...info, lines: next } });
              return (
                <div key={i} className="grid gap-2 rounded-md border border-slate-200 p-3 sm:grid-cols-[1fr_2fr]">
                  <Field
                    label="Label"
                    value={line.label}
                    placeholder="Payment"
                    onChange={(v) => setLines(lines.map((x, j) => (i === j ? { ...x, label: v.slice(0, 30) } : x)))}
                  />
                  <Field
                    label="Text"
                    value={line.value}
                    placeholder="UPI, cards, cash"
                    onChange={(v) => setLines(lines.map((x, j) => (i === j ? { ...x, value: v.slice(0, 80) } : x)))}
                  />
                  <div className="sm:col-span-2">
                    <RowActions
                      onRemove={() => setLines(lines.filter((_, j) => j !== i))}
                      onUp={i > 0 ? () => setLines(moveItem(lines, i, i - 1)) : null}
                      onDown={i < lines.length - 1 ? () => setLines(moveItem(lines, i, i + 1)) : null}
                    />
                  </div>
                </div>
              );
            })}
            {(footer.info?.lines ?? []).length < 6 && (
              <Button
                type="button"
                variant="secondary"
                onClick={() =>
                  patch("footer", {
                    info: {
                      show: footer.info?.show !== false,
                      title: footer.info?.title ?? "",
                      lines: [...(footer.info?.lines ?? []), { label: "", value: "" }],
                    },
                  })
                }
              >
                Add a line
              </Button>
            )}

            <p className="mt-2 text-sm font-medium text-slate-700">Bottom line</p>
            <Field
              label="Copyright text"
              value={footer.copyright ?? ""}
              placeholder={`© ${new Date().getFullYear()} Your restaurant. All rights reserved.`}
              hint="Leave empty for the standard line with this year and your restaurant's name."
              onChange={(v) => patch("footer", { copyright: v.slice(0, 120) })}
            />
            <div className="grid gap-3 sm:grid-cols-2">
              <Field
                label="FSSAI licence number"
                value={footer.fssai ?? ""}
                hint="Optional. Shown beside the copyright."
                onChange={(v) => patch("footer", { fssai: v.slice(0, 20) })}
              />
              <Field
                label="GSTIN"
                value={footer.gstin ?? ""}
                placeholder="08ABCDE1234F1Z5"
                hint="Optional. 15 letters and digits."
                onChange={(v) => patch("footer", { gstin: v.toUpperCase().slice(0, 15) })}
              />
            </div>

            <p className="text-sm font-medium text-slate-700">Contact links</p>
            {footer.contacts.map((c, i) => (
              <div key={i} className="grid gap-2 rounded-md border border-slate-200 p-3 sm:grid-cols-[1fr_1fr_auto]">
                <Field
                  label="Label"
                  value={c.label}
                  onChange={(v) =>
                    patch("footer", { contacts: footer.contacts.map((x, j) => (i === j ? { ...x, label: v } : x)) })
                  }
                />
                <Field
                  label="Link"
                  value={c.url}
                  placeholder="tel:+91... or mailto:..."
                  onChange={(v) =>
                    patch("footer", { contacts: footer.contacts.map((x, j) => (i === j ? { ...x, url: v } : x)) })
                  }
                />
                <RowActions onRemove={() => patch("footer", { contacts: footer.contacts.filter((_, j) => j !== i) })} />
              </div>
            ))}
            <Button
              type="button"
              variant="secondary"
              onClick={() => patch("footer", { contacts: [...footer.contacts, { label: "", url: "" }] })}
            >
              Add contact
            </Button>

            <p className="mt-2 text-sm font-medium text-slate-700">Social links</p>
            {footer.socials.map((c, i) => (
              <div key={i} className="grid gap-2 rounded-md border border-slate-200 p-3 sm:grid-cols-[1fr_1fr_auto]">
                <Field
                  label="Label"
                  value={c.label}
                  onChange={(v) =>
                    patch("footer", { socials: footer.socials.map((x, j) => (i === j ? { ...x, label: v } : x)) })
                  }
                />
                <Field
                  label="Link"
                  value={c.url}
                  onChange={(v) =>
                    patch("footer", { socials: footer.socials.map((x, j) => (i === j ? { ...x, url: v } : x)) })
                  }
                />
                <RowActions onRemove={() => patch("footer", { socials: footer.socials.filter((_, j) => j !== i) })} />
              </div>
            ))}
            <Button
              type="button"
              variant="secondary"
              onClick={() => patch("footer", { socials: [...footer.socials, { label: "", url: "" }] })}
            >
              Add social link
            </Button>
          </div>
        </Card>
      </div>

      {canEdit && (
        <div
          className="sticky bottom-0 -mx-3 border-t border-slate-200 bg-white/95 px-3 py-3 backdrop-blur sm:mx-0"
          data-tour="landing-save"
        >
          <Button onClick={save} disabled={saving} className="w-full sm:w-auto">
            {saving ? "Saving..." : "Save landing page"}
          </Button>
        </div>
      )}
    </div>
  );
}
