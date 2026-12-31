import { todayIst } from "../../../lib/istDate";
import type { PromoBanner } from "../../../lib/types";

/**
 * Which offer banner pops up on this visit. The server sends only the live ones (switched on, inside their dates),
 * in the admin's order. One shows per visit and they take turns: this device remembers the last one it showed and
 * starts after it, skipping any that their own "how often" does not allow yet:
 * - always: every time the landing page opens;
 * - session: once per visit (this browser tab; a new tab or a closed browser is a new visit);
 * - daily: once a day on this device, by Indian date.
 * Nothing is remembered until the offer actually pops up (markOfferShown), so the delay can't use up a turn.
 */
const LOCAL_KEY = "selforder_offer_state_v1";
const SESSION_KEY = "selforder_offer_session_v1";

interface LocalState {
  last?: string;
  /** Banner id → the Indian date it last showed (for "daily"). */
  daily?: Record<string, string>;
}

function read<T>(storage: () => Storage, key: string, fallback: T): T {
  try {
    const raw = storage().getItem(key);
    return raw ? { ...fallback, ...(JSON.parse(raw) as T) } : fallback;
  } catch {
    return fallback;
  }
}

function write(storage: () => Storage, key: string, value: unknown) {
  try {
    storage().setItem(key, JSON.stringify(value));
  } catch {
    // private mode without storage: the offer just follows "always"
  }
}

const local = () => localStorage;
const session = () => sessionStorage;

type Offer = Pick<PromoBanner, "_id" | "showFrequency">;

export function offerAllowed(
  banner: Offer,
  state = read<LocalState>(local, LOCAL_KEY, {}),
  seen = sessionSeen(),
): boolean {
  const how = banner.showFrequency ?? "daily";
  if (how === "session") return !seen.includes(banner._id);
  if (how === "daily") return state.daily?.[banner._id] !== todayIst();
  return true;
}

function sessionSeen(): string[] {
  return read<{ seen: string[] }>(session, SESSION_KEY, { seen: [] }).seen;
}

/** The offer for this visit: the next one after the last shown that is allowed now, or none. */
export function pickOffer<T extends Offer>(banners: T[]): T | undefined {
  if (banners.length === 0) return undefined;
  const state = read<LocalState>(local, LOCAL_KEY, {});
  const seen = sessionSeen();
  const lastIndex = banners.findIndex((b) => b._id === state.last);
  for (let step = 1; step <= banners.length; step++) {
    const banner = banners[(lastIndex + step) % banners.length];
    if (offerAllowed(banner, state, seen)) return banner;
  }
  return undefined;
}

/** Remembers that the offer popped up: it was this device's turn, and counts for its "how often". */
export function markOfferShown(banner: Offer) {
  const state = read<LocalState>(local, LOCAL_KEY, {});
  const today = todayIst();
  // Keep only today's dates, so the list never grows.
  const daily = Object.fromEntries(
    Object.entries(state.daily ?? {}).filter(([, date]) => date === today),
  );
  if ((banner.showFrequency ?? "daily") === "daily") daily[banner._id] = today;
  write(local, LOCAL_KEY, { last: banner._id, daily });
  const seen = sessionSeen();
  if (!seen.includes(banner._id))
    write(session, SESSION_KEY, { seen: [...seen, banner._id] });
}
