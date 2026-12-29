import { createPortal } from "react-dom";
import { Flame, Leaf, Utensils } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import { tr, type Lang } from "../lib/i18n";
import { SERVE_WHEN_LABEL, type MenuFoodItem, type SelectedModifier, type ServeWhen } from "../lib/types";
import { BestsellerTag, FoodTypeIcon, RatingChip } from "./FoodBadges";

export interface DishAddPayload {
  quantity: number;
  /** The spice choice (if any) followed by the guest's own comment. */
  note: string;
  modifiers: SelectedModifier[];
  isJain: boolean;
  /** Beverages, desserts...: serve before or after the meal (only asked when the dish's category has it on). */
  serveWhen?: ServeWhen | null;
  /** Staff only: pack this dish (parcel), which adds its packaging charge. */
  isPacked?: boolean;
}

type Spice = "less" | "spicy";

const SPICE_LABEL: Record<Spice, string> = { less: "Less spicy", spicy: "Spicy" };

export default function DishDialog({
  food,
  lang = "en",
  onClose,
  onAdd,
  canOrder = true,
  allowPack = false,
  initial,
  submitLabel = "Add",
}: {
  /** Editing a dish already in the cart: start from what was chosen before instead of the defaults. */
  initial?: DishAddPayload;
  /** The button text before the price ("Add" for a new dish, "Update" when editing). */
  submitLabel?: string;
  /** Staff screens (POS, captain) can mark a dish to be packed. */
  allowPack?: boolean;
  /** False when the admin has turned ordering off for this guest: the dish is shown for information only. */
  canOrder?: boolean;
  food: MenuFoodItem | null;
  lang?: Lang;
  onClose: () => void;
  onAdd: (food: MenuFoodItem, payload: DishAddPayload) => void;
}) {
  const [qty, setQty] = useState(1);
  const [note, setNote] = useState("");
  const [jain, setJain] = useState(false);
  const [packed, setPacked] = useState(false);
  const [serveWhen, setServeWhen] = useState<ServeWhen>("after");
  const [spice, setSpice] = useState<Spice | null>(null);
  // For single groups the value is one label; for multi it's a set of labels.
  const [single, setSingle] = useState<Record<string, string>>({});
  const [multi, setMulti] = useState<Record<string, Set<string>>>({});

  const groups = useMemo(() => food?.modifierGroups ?? [], [food]);

  // Reset selections whenever a new dish opens; default required single-groups to their first option.
  useEffect(() => {
    if (!food) return;
    // The spice pick is saved at the front of the note ("Less spicy · no onions"); take it apart again.
    const spiceFromNote = (Object.keys(SPICE_LABEL) as Spice[]).find(
      (level) => initial && (initial.note === SPICE_LABEL[level] || initial.note.startsWith(`${SPICE_LABEL[level]} · `)),
    );
    setQty(initial?.quantity ?? 1);
    setNote(
      initial
        ? spiceFromNote
          ? initial.note.slice(SPICE_LABEL[spiceFromNote].length).replace(/^ · /, "")
          : initial.note
        : "",
    );
    setJain(initial?.isJain ?? false);
    setPacked(initial?.isPacked ?? false);
    setServeWhen(initial?.serveWhen ?? "after");
    setSpice(spiceFromNote ?? null);
    const s: Record<string, string> = {};
    const m: Record<string, Set<string>> = {};
    for (const g of food.modifierGroups ?? []) {
      const chosen = (initial?.modifiers ?? []).filter((mod) => mod.groupName === g.name).map((mod) => mod.label);
      if (g.type === "single") {
        if (chosen[0]) s[g.name] = chosen[0];
        else if (g.required && g.options[0]) s[g.name] = g.options[0].label;
      } else if (chosen.length) {
        m[g.name] = new Set(chosen);
      }
    }
    setSingle(s);
    setMulti(m);
  }, [food, initial]);

  useEffect(() => {
    if (!food) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = previous;
    };
  }, [food, onClose]);

  if (!food) return null;

  const selected: SelectedModifier[] = [];
  for (const g of groups) {
    if (g.type === "single") {
      const label = single[g.name];
      const opt = g.options.find((o) => o.label === label);
      if (opt) selected.push({ groupName: g.name, label: opt.label, priceDelta: opt.priceDelta });
    } else {
      for (const label of multi[g.name] ?? []) {
        const opt = g.options.find((o) => o.label === label);
        if (opt) selected.push({ groupName: g.name, label: opt.label, priceDelta: opt.priceDelta });
      }
    }
  }
  const unitPrice = food.price + selected.reduce((s, m) => s + m.priceDelta, 0);
  const missingRequired = groups.some((g) => g.required && g.type === "single" && !single[g.name]);

  function toggleMulti(group: string, label: string) {
    setMulti((prev) => {
      const set = new Set(prev[group] ?? []);
      if (set.has(label)) set.delete(label);
      else set.add(label);
      return { ...prev, [group]: set };
    });
  }

  function add() {
    if (!food || missingRequired) return;
    const comment = [spice && food.spiceAdjustable !== false ? SPICE_LABEL[spice] : "", note.trim()]
      .filter(Boolean)
      .join(" · ");
    onAdd(food, {
      quantity: qty,
      note: comment,
      modifiers: selected,
      isJain: jainAllowed && jain,
      ...(food.askServeTiming && { serveWhen }),
      ...(allowPack && packed && { isPacked: true }),
    });
    onClose();
  }

  const name = tr(food, lang, "name");
  const description = tr(food, lang, "description");
  // Some dishes can't be made without onion and garlic, so they can't be marked Jain.
  const jainAllowed = food.jainAvailable !== false;
  // Spice choices are hidden for dishes where they make no sense (desserts, drinks...).
  const spiceAllowed = food.spiceAdjustable !== false;

  // Drawn on the page body: inside the captain's sliding sheet (a transformed box) "fixed" is measured from that
  // sheet, which cut the pop-up off and pushed it sideways on phones.
  return createPortal(
    <div
      className="fixed inset-0 z-[60] flex items-end justify-center bg-black/50 sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={name}
    >
      <div
        className="flex max-h-[92dvh] w-full max-w-md flex-col overflow-hidden rounded-t-2xl bg-white sm:max-h-[90dvh] sm:rounded-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        <div className="relative">
          {food.imageUrl ? (
            <img src={food.imageUrl} alt={name} className="h-36 w-full rounded-t-2xl object-cover sm:h-52" />
          ) : (
            <div className="flex h-28 w-full items-center justify-center rounded-t-2xl bg-gradient-to-br sm:h-36 from-orange-100 to-amber-50 text-5xl font-bold text-orange-300">
              {name.charAt(0).toUpperCase()}
            </div>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="absolute right-3 top-3 flex h-10 w-10 items-center justify-center rounded-xl bg-white/90 text-lg text-slate-700 shadow-md hover:bg-white"
          >
            ✕
          </button>
        </div>

        <div className="p-4">
          <div className="flex flex-wrap items-center gap-1.5">
            <FoodTypeIcon type={food.foodType} />
            <RatingChip rating={food.guestRating ?? food.rating} />
            {food.reviewCount ? <span className="text-xs text-slate-400">({food.reviewCount})</span> : null}
            {food.isBestseller && <BestsellerTag emoji={food.bestsellerEmoji} />}
          </div>

          <h2 className="mt-2 text-lg font-bold leading-snug text-slate-900">{name}</h2>
          <p className="mt-1 text-base font-bold text-slate-800">₹{food.price.toFixed(2)}</p>
          {(food.components ?? []).length > 0 && (
            <p className="mt-2 rounded-lg bg-orange-50 px-3 py-2 text-sm font-medium text-orange-800">
              Includes {food.components!.map((p) => (p.quantity > 1 ? `${p.quantity}× ${p.name}` : p.name)).join(", ")}
            </p>
          )}
          {description ? (
            <p className="mt-3 whitespace-pre-line text-sm leading-relaxed text-slate-600">{description}</p>
          ) : null}

          {groups.map((g) => (
            <div key={g.name} className="mt-4">
              <p className="mb-1.5 text-sm font-semibold text-slate-800">
                {g.name}
                {g.required && <span className="ml-1 text-xs font-normal text-red-500">required</span>}
                {g.type === "multi" && <span className="ml-1 text-xs font-normal text-slate-400">choose any</span>}
                {g.type === "single" && !g.required && (
                  <span className="ml-1 text-xs font-normal text-slate-400">tap again to clear</span>
                )}
              </p>
              <div className="flex flex-col gap-1.5">
                {g.options.map((o) => {
                  const checked =
                    g.type === "single" ? single[g.name] === o.label : (multi[g.name]?.has(o.label) ?? false);
                  return (
                    <label
                      key={o.label}
                      className={`flex cursor-pointer items-center justify-between rounded-xl border px-3 py-2 text-sm ${
                        checked ? "border-orange-500 bg-orange-50" : "border-slate-200"
                      }`}
                    >
                      <span className="flex items-center gap-2 text-slate-700">
                        <input
                          type={g.type === "single" ? "radio" : "checkbox"}
                          name={`grp-${g.name}`}
                          checked={checked}
                          disabled={!canOrder}
                          // A radio only fires onChange when it becomes selected: tapping the chosen option of an
                          // optional group again takes the choice back.
                          onClick={() => {
                            if (g.type === "single" && !g.required && checked) {
                              setSingle((p) => {
                                const next = { ...p };
                                delete next[g.name];
                                return next;
                              });
                            }
                          }}
                          onChange={() =>
                            g.type === "single"
                              ? setSingle((p) => ({ ...p, [g.name]: o.label }))
                              : toggleMulti(g.name, o.label)
                          }
                        />
                        {o.label}
                      </span>
                      {o.priceDelta !== 0 && (
                        <span className="text-slate-500">
                          {o.priceDelta > 0 ? "+" : ""}₹{o.priceDelta.toFixed(2)}
                        </span>
                      )}
                    </label>
                  );
                })}
              </div>
            </div>
          ))}

          {canOrder && (
            <>
              <div className="mt-4 flex flex-col gap-3">
                <div>
                  <p className="mb-1.5 text-sm font-semibold text-slate-800">Preparation</p>
                  <div className="grid grid-cols-2 gap-2" role="group" aria-label="Regular or Jain">
                    <button
                      type="button"
                      aria-pressed={!jain}
                      onClick={() => setJain(false)}
                      className={`flex min-h-[44px] items-center justify-center gap-2 rounded-xl border px-3 text-sm font-semibold ${
                        !jain ? "border-orange-500 bg-orange-50 text-orange-800" : "border-slate-200 text-slate-600"
                      }`}
                    >
                      <Utensils size={16} aria-hidden="true" />
                      Regular
                    </button>
                    <button
                      type="button"
                      aria-pressed={jain}
                      disabled={!jainAllowed}
                      onClick={() => setJain(true)}
                      className={`flex min-h-[44px] items-center justify-center gap-2 rounded-xl border px-3 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-50 ${
                        jain ? "border-emerald-500 bg-emerald-50 text-emerald-800" : "border-slate-200 text-slate-600"
                      }`}
                    >
                      <Leaf size={16} aria-hidden="true" />
                      Jain
                    </button>
                  </div>
                  <p className="mt-1 text-xs text-slate-500">
                    {jainAllowed
                      ? "Jain means no onion and no garlic."
                      : "This dish can't be made Jain (it needs onion or garlic)."}
                  </p>
                </div>
                {food.askServeTiming && (
                  <div>
                    <p className="mb-1.5 text-sm font-semibold text-slate-800">When should we serve this?</p>
                    <div className="grid grid-cols-3 gap-2" role="group" aria-label="Serve before, with or after the meal">
                      {(["before", "with", "after"] as const).map((when) => (
                        <button
                          key={when}
                          type="button"
                          aria-pressed={serveWhen === when}
                          onClick={() => setServeWhen(when)}
                          className={`min-h-[44px] rounded-xl border px-2 text-sm font-semibold ${
                            serveWhen === when
                              ? "border-orange-500 bg-orange-50 text-orange-800"
                              : "border-slate-200 text-slate-600"
                          }`}
                        >
                          {SERVE_WHEN_LABEL[when]}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
                {allowPack && (
                  <div>
                    <p className="mb-1.5 text-sm font-semibold text-slate-800">Serving</p>
                    <div className="grid grid-cols-2 gap-2" role="group" aria-label="Serve here or pack">
                      {([false, true] as const).map((pack) => (
                        <button
                          key={String(pack)}
                          type="button"
                          aria-pressed={packed === pack}
                          onClick={() => setPacked(pack)}
                          className={`min-h-[40px] rounded-xl border px-3 text-sm font-semibold ${
                            packed === pack
                              ? "border-orange-500 bg-orange-50 text-orange-800"
                              : "border-slate-200 text-slate-600"
                          }`}
                        >
                          {pack ? "Pack" : "Serve here"}
                        </button>
                      ))}
                    </div>
                    <p className="mt-1 text-xs text-slate-500">
                      Pack puts this dish in a parcel. Its packaging charge, if it has one, is added to the bill.
                    </p>
                  </div>
                )}
                {spiceAllowed && (
                  <div>
                    <p className="mb-1.5 text-sm font-semibold text-slate-800">Spice</p>
                    <div className="grid grid-cols-2 gap-2" role="group" aria-label="Spice level">
                      {(["less", "spicy"] as const).map((level) => {
                        const active = spice === level;
                        return (
                          <button
                            key={level}
                            type="button"
                            aria-pressed={active}
                            onClick={() => setSpice(active ? null : level)}
                            className={`flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border px-3 text-sm font-semibold ${
                              active
                                ? level === "spicy"
                                  ? "border-red-500 bg-red-50 text-red-700"
                                  : "border-amber-500 bg-amber-50 text-amber-800"
                                : "border-slate-200 text-slate-600"
                            }`}
                          >
                            <Flame
                              size={16}
                              aria-hidden="true"
                              className={level === "spicy" ? "text-red-500" : "text-amber-500"}
                            />
                            {level === "spicy" && (
                              <Flame size={16} aria-hidden="true" className="-ml-2.5 text-red-500" />
                            )}
                            {SPICE_LABEL[level]}
                          </button>
                        );
                      })}
                    </div>
                    <p className="mt-1 text-xs text-slate-500">
                      Tap again to clear. Leave both off for the usual spice.
                    </p>
                  </div>
                )}
              </div>

              <label className="mt-4 block text-sm font-semibold text-slate-800">
                Comment for the kitchen <span className="font-normal text-slate-400">(optional)</span>
                <textarea
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                  rows={2}
                  maxLength={200}
                  placeholder="e.g. no onions, less spicy"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                />
              </label>

            </>
          )}
        </div>
        </div>

        {canOrder && (
          <div className="shrink-0 border-t border-slate-200 bg-white p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
            <div className="flex items-center gap-3">
                <div className="flex h-12 items-center justify-between rounded-xl border border-slate-300 px-1">
                  <button
                    onClick={() => setQty((q) => Math.max(1, q - 1))}
                    aria-label="Decrease quantity"
                    className="flex h-full w-9 items-center justify-center text-xl font-bold text-slate-600"
                  >
                    −
                  </button>
                  <span className="w-6 text-center text-base font-bold tabular-nums">{qty}</span>
                  <button
                    onClick={() => setQty((q) => q + 1)}
                    aria-label="Increase quantity"
                    className="flex h-full w-9 items-center justify-center text-xl font-bold text-slate-600"
                  >
                    +
                  </button>
                </div>
                <button
                  onClick={add}
                  disabled={missingRequired}
                  className="flex h-12 flex-1 items-center justify-center rounded-xl bg-orange-600 text-base font-bold tracking-wide text-white shadow-sm hover:bg-orange-700 disabled:opacity-50"
                >
                  {submitLabel} · ₹{(unitPrice * qty).toFixed(2)}
                </button>
            </div>
              {missingRequired && (
                <p className="mt-1.5 text-xs text-red-500">Please choose the required options above.</p>
              )}
          </div>
        )}
      </div>
    </div>,
    document.body
  );
}
