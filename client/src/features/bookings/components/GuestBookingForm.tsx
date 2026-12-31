import { Moon, MoonStar, Sun, Sunrise, Sunset, type LucideIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { todayIst } from "../../../lib/istDate";
import type { BookingAvailabilitySlot, BookingSettings } from "../../../lib/types";
import { api, extractErrorMessage } from "../../../shared/api/client";
import { groupByDayPart, type DayPartKey, type SlotGroup } from "../dayParts";
import { formatSlotLabel, type BookingDone } from "../format";

// The guest's own table booking: the website's /book page and the table sign-in page's "Reserve a table for later" use
// this one form. It uses the guest pages' styles (styles/order.css), which the page that shows it loads.


function addDays(date: string, days: number): string {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

const SLOT_NOTE: Record<NonNullable<BookingAvailabilitySlot["reason"]>, string> = {
  full: "Fully booked",
  too_soon: "Too soon",
  past: "Passed",
  too_far: "Not open yet",
};

const DAY_PART_ICON: Record<DayPartKey, LucideIcon> = {
  sunrise: Sunrise,
  afternoon: Sun,
  sunset: Sunset,
  night: Moon,
  late: MoonStar,
};

/** "3 free", or why none of the part's times can be booked ("Fully booked", "Passed"...). */
function groupNote(group: SlotGroup<BookingAvailabilitySlot>): string {
  if (group.free > 0) return `${group.free} free`;
  const reasons = new Set(group.slots.map((s) => s.reason ?? null));
  const only = reasons.size === 1 ? [...reasons][0] : null;
  return only ? SLOT_NOTE[only] : "Not available";
}

/**
 * Date, time, name, mobile, number of guests and a note. Every time of the day is shown; the ones that can't be booked
 * (all tables taken, too soon, passed) are greyed and marked "Not available". The rules come from Bookings → Settings.
 */
export function GuestBookingForm({
  settings,
  source,
  onDone,
  heading,
}: {
  settings: BookingSettings;
  source: "website" | "table";
  onDone: (done: BookingDone) => void;
  /** Shown at the top of the form (the /book page's title and line). */
  heading?: React.ReactNode;
}) {
  const today = todayIst();
  const lastDay = addDays(today, settings.maxDaysAhead ?? 30);
  const maxParty = settings.maxPartySize ?? 10;
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [party, setParty] = useState(2);
  const [date, setDate] = useState(today);
  const [slot, setSlot] = useState("");
  const [part, setPart] = useState<DayPartKey | null>(null);
  const [notes, setNotes] = useState("");
  const [slots, setSlots] = useState<BookingAvailabilitySlot[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);

  // A slot that was free a moment ago may be gone by the time the guest picks it, so the list reloads with the date.
  useEffect(() => {
    let alive = true;
    api
      .get<BookingAvailabilitySlot[]>("/bookings/public/availability", { params: { date } })
      .then((res) => alive && setSlots(res.data))
      .catch(() => alive && setSlots([]))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [date]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!name.trim()) return setError("Please enter your name");
    if (!phone.trim()) return setError("Please enter your mobile number");
    if (party > maxParty) return setError(`For more than ${maxParty} guests, please call us to book`);
    if (!slot) return setError("Choose a time");
    setSending(true);
    try {
      await api.post("/bookings/public", {
        customerName: name.trim(),
        phone: phone.trim(),
        partySize: party,
        bookingDate: date,
        slotStart: slot,
        notes: notes.trim() || undefined,
        source,
      });
      onDone({ name: name.trim(), date, slot, phone: phone.trim() });
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      setSending(false);
    }
  }

  const free = slots.filter((s) => s.available).length;
  const groups = groupByDayPart(slots);
  // Only the chosen part of the day shows its times; until the guest picks one, the first part with a free time.
  const current = groups.find((g) => g.part.key === part) ?? groups.find((g) => g.free > 0) ?? groups[0];
  const dayNote =
    slots.length > 0 && free === 0
      ? slots.every((s) => s.reason === "too_far")
        ? `Bookings open ${settings.maxDaysAhead ?? 30} days ahead. Choose an earlier date.`
        : "Not available: every time on this date is taken or has passed. Choose another date."
      : null;

  return (
    <form className="order-form" onSubmit={submit} noValidate data-testid="guest-booking-form">
      {heading}
      {error && <p className="order-note order-note--error">{error}</p>}
      <div className="field">
        <label className="field__label" htmlFor="bk-date">
          Date
        </label>
        <input
          className="field__input"
          id="bk-date"
          type="date"
          min={today}
          max={lastDay}
          value={date}
          onChange={(e) => {
            // A new date: the old pick may not exist there, and its times load again.
            setDate(e.target.value || today);
            setSlot("");
            setPart(null);
            setLoading(true);
          }}
          required
        />
        <p className="field__hint">You can book up to {settings.maxDaysAhead ?? 30} days ahead.</p>
      </div>
      <div className="field">
        <span className="field__label" id="bk-slot-label">
          Time
        </span>
        {loading ? (
          <p className="field__hint">Loading times…</p>
        ) : slots.length === 0 ? (
          <p className="field__hint">No times on this date.</p>
        ) : (
          <>
            {dayNote && <p className="order-note order-note--info">{dayNote}</p>}
            {groups.length > 1 && (
              <div
                className="daypart-tabs"
                role="tablist"
                aria-label="Part of the day"
                style={{ "--parts": groups.length } as React.CSSProperties}
              >
                {groups.map((g) => {
                  const Icon = DAY_PART_ICON[g.part.key];
                  const selected = current?.part.key === g.part.key;
                  return (
                    <button
                      key={g.part.key}
                      type="button"
                      role="tab"
                      aria-selected={selected}
                      aria-controls="bk-slot-panel"
                      className={`daypart-tab daypart-tab--${g.part.key}${selected ? " daypart-tab--active" : ""}${
                        g.free === 0 ? " daypart-tab--off" : ""
                      }`}
                      data-testid={`daypart-tab-${g.part.key}`}
                      onClick={() => setPart(g.part.key)}
                    >
                      <span className="daypart-tab__icon">
                        <Icon size={18} aria-hidden="true" />
                      </span>
                      <span className="daypart-tab__label">{g.part.label}</span>
                      <span className="daypart-tab__count">{groupNote(g)}</span>
                    </button>
                  );
                })}
              </div>
            )}
            {current && (
              <div id="bk-slot-panel" role="tabpanel" aria-labelledby="bk-slot-label" data-testid="daypart-panel">
                <p className="daypart-panel__range">
                  {current.part.label} · {current.part.range}
                </p>
                <div className="slot-grid">
                  {current.slots.map((s) =>
                    s.available ? (
                      <button
                        key={s.slotStart}
                        type="button"
                        className={`slot-box${slot === s.slotStart ? " slot-box--active" : ""}`}
                        aria-pressed={slot === s.slotStart}
                        onClick={() => setSlot(s.slotStart)}
                      >
                        {formatSlotLabel(s.slotStart)}
                      </button>
                    ) : (
                      <button
                        key={s.slotStart}
                        type="button"
                        className="slot-box slot-box--off"
                        disabled
                        aria-label={`${formatSlotLabel(s.slotStart)}: not available`}
                      >
                        {formatSlotLabel(s.slotStart)}
                        <span className="slot-box__note">{s.reason ? SLOT_NOTE[s.reason] : "Not available"}</span>
                      </button>
                    )
                  )}
                </div>
              </div>
            )}
          </>
        )}
      </div>
      <div className="field">
        <label className="field__label" htmlFor="bk-party">
          Number of guests
        </label>
        <input
          className="field__input"
          id="bk-party"
          type="number"
          inputMode="numeric"
          min={1}
          max={maxParty}
          value={party}
          onChange={(e) => setParty(Math.max(1, Number(e.target.value) || 1))}
          required
        />
        <p className="field__hint">Up to {maxParty} guests online. For a bigger group, please call us.</p>
      </div>
      <div className="field">
        <label className="field__label" htmlFor="bk-name">
          Your name
        </label>
        <input className="field__input" id="bk-name" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} required />
      </div>
      <div className="field">
        <label className="field__label" htmlFor="bk-phone">
          Mobile number
        </label>
        <input
          className="field__input"
          id="bk-phone"
          type="tel"
          inputMode="tel"
          autoComplete="tel"
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
          required
        />
        <p className="field__hint">We text you when the table is confirmed.</p>
      </div>
      <div className="field">
        <label className="field__label" htmlFor="bk-notes">
          Note <span className="field__optional">(optional)</span>
        </label>
        <textarea
          className="field__input"
          id="bk-notes"
          rows={2}
          maxLength={300}
          placeholder="A birthday, a high chair, a quiet corner…"
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
        />
      </div>
      <button className="btn btn--primary btn--lg btn--block" type="submit" disabled={sending}>
        {sending ? "Sending…" : "Send booking request"}
      </button>
    </form>
  );
}
