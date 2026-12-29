import { useCallback, useEffect, useRef, useState } from "react";

import type { StaffAlert } from "../../lib/types";
import { buzz, playTone } from "../../shared/sound";
import { getAlertPrefs, SILENT, useAlertPrefs, type AlertKind } from "./prefs";

const READ_KEY = "selforder_alert_read_v1";
const CLEARED_KEY = "selforder_alert_cleared_v1";
const TOAST_MS = 7000;
const MAX_TOASTS = 3;

export interface AlertToast {
  id: number;
  alert: StaffAlert;
}

function loadKeys(storageKey: string): Set<string> {
  try {
    const raw = JSON.parse(localStorage.getItem(storageKey) || "[]");
    return new Set(Array.isArray(raw) ? raw.filter((k): k is string => typeof k === "string") : []);
  } catch {
    return new Set();
  }
}

function saveKeys(storageKey: string, keys: Set<string>) {
  try {
    localStorage.setItem(storageKey, JSON.stringify([...keys]));
  } catch {
    // Not saved: it comes back after a reload.
  }
}

const loadRead = () => loadKeys(READ_KEY);
const saveRead = (keys: Set<string>) => saveKeys(READ_KEY, keys);
const loadCleared = () => loadKeys(CLEARED_KEY);
const saveCleared = (keys: Set<string>) => saveKeys(CLEARED_KEY, keys);

let toastId = 0;

/** When several kinds arrive together each is heard, a moment apart, most urgent first. */
const SOUND_ORDER: AlertKind[] = ["request", "ready", "cancelled"];

function sound(kinds: Set<AlertKind>) {
  const prefs = getAlertPrefs();
  if (prefs.volume <= 0) return;
  let delay = 0;
  for (const kind of SOUND_ORDER) {
    if (!kinds.has(kind)) continue;
    const tone = prefs.tones[kind];
    if (tone === SILENT) continue;
    setTimeout(() => playTone(tone, prefs.volume), delay);
    delay += 900;
  }
  if (prefs.vibrate) buzz();
}

/**
 * Works out what is new in the list of alerts: a toast and a sound for each new one, and what has not been read
 * on this device yet. Nothing rings for what was already there when the screen opened, or for an alert the screen is
 * already showing (`suppress`: it counts as read). `accept` narrows the list for this screen (a captain's own tables)
 * without ringing for what a changed choice reveals.
 */
export function useAlertFeed(
  alerts: StaffAlert[] | undefined,
  { accept, suppress }: { accept?: (a: StaffAlert) => boolean; suppress?: (a: StaffAlert) => boolean },
) {
  const [read, setRead] = useState<Set<string>>(loadRead);
  // Cleared on this device: hidden until something new happens for that order (its key changes).
  const [cleared, setCleared] = useState<Set<string>>(loadCleared);
  const [toasts, setToasts] = useState<AlertToast[]>([]);
  const { autoClear } = useAlertPrefs();
  // The clock the auto-clear is measured against, moved on every 30 seconds.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);
  const known = useRef<Set<string> | null>(null);
  const acceptRef = useRef(accept);
  const suppressRef = useRef(suppress);
  useEffect(() => {
    acceptRef.current = accept;
    suppressRef.current = suppress;
  });

  useEffect(() => {
    if (!alerts) return;
    const keys = new Set(alerts.map((a) => a.key));
    const before = known.current;
    known.current = keys;

    // Read marks only matter for what is still listed.
    setRead((current) => {
      const kept = new Set([...current].filter((k) => keys.has(k)));
      if (kept.size === current.size) return current;
      saveRead(kept);
      return kept;
    });
    setCleared((current) => {
      const kept = new Set([...current].filter((k) => keys.has(k)));
      if (kept.size === current.size) return current;
      saveCleared(kept);
      return kept;
    });

    if (!before) return; // the first list: what is already there is not news
    const fresh = alerts.filter((a) => !before.has(a.key) && (acceptRef.current ? acceptRef.current(a) : true));
    if (fresh.length === 0) return;
    const seen = fresh.filter((a) => suppressRef.current?.(a));
    const news = fresh.filter((a) => !suppressRef.current?.(a));
    if (seen.length > 0) {
      setRead((current) => {
        const next = new Set(current);
        for (const a of seen) next.add(a.key);
        saveRead(next);
        return next;
      });
    }
    if (news.length === 0) return;
    const added = news.map((alert): AlertToast => ({ id: ++toastId, alert }));
    setToasts((current) => [...current, ...added].slice(-MAX_TOASTS));
    for (const toast of added) {
      setTimeout(() => setToasts((current) => current.filter((t) => t.id !== toast.id)), TOAST_MS);
    }
    sound(new Set(news.map((a) => a.kind)));
  }, [alerts]);

  // What this screen shows: its own alerts that were not cleared and, unless auto-clear is off, are not too old.
  const limit = autoClear > 0 ? autoClear * 60_000 : Infinity;
  const visible = (alerts ?? []).filter(
    (a) => (accept ? accept(a) : true) && !cleared.has(a.key) && now - new Date(a.at).getTime() < limit,
  );
  const unread = visible.filter((a) => !read.has(a.key)).length;
  // Alerts this screen would show but that auto-clear has already taken out (the panel tells the person).
  const expired = (alerts ?? []).filter(
    (a) => (accept ? accept(a) : true) && !cleared.has(a.key) && now - new Date(a.at).getTime() >= limit,
  ).length;

  const markRead = useCallback((keys: string[]) => {
    setRead((current) => {
      if (keys.every((k) => current.has(k))) return current;
      const next = new Set(current);
      for (const k of keys) next.add(k);
      saveRead(next);
      return next;
    });
  }, []);

  /** Takes these out of the bell on this device. */
  const clear = useCallback((keys: string[]) => {
    setCleared((current) => {
      const next = new Set(current);
      for (const k of keys) next.add(k);
      saveCleared(next);
      return next;
    });
  }, []);

  const dismissToast = useCallback((id: number) => setToasts((current) => current.filter((t) => t.id !== id)), []);

  return { visible, read, unread, expired, toasts, markRead, clear, dismissToast };
}
