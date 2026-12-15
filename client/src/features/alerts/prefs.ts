import { useSyncExternalStore } from "react";

export type AlertKind = "ready" | "cancelled" | "request";

/** What each kind of alert is called on screen. */
export const ALERT_LABEL: Record<AlertKind, string> = {
  request: "Table request",
  ready: "Ready to serve",
  cancelled: "Cancelled",
};

/** The tone id that means no sound for that kind (the alert still shows). */
export const SILENT = "off";

/** How long a notification stays in the bell before it clears itself (0 = until it is cleared by hand). */
export const AUTO_CLEAR_CHOICES: { minutes: number; label: string }[] = [
  { minutes: 15, label: "15 min" },
  { minutes: 30, label: "30 min" },
  { minutes: 60, label: "1 hour" },
  { minutes: 0, label: "Never" },
];

export function autoClearLabel(minutes: number): string {
  return AUTO_CLEAR_CHOICES.find((c) => c.minutes === minutes)?.label ?? `${minutes} min`;
}

export interface AlertPrefs {
  /** 0 mutes every alert on this device. */
  volume: number;
  /** Tone id per kind (`NOTIFICATION_TONES`), or `SILENT`. */
  tones: Record<AlertKind, string>;
  vibrate: boolean;
  /** Minutes a notification stays in the bell, from when it happened; 0 keeps it until cleared. */
  autoClear: number;
}

const KEY = "selforder_alert_prefs_v1";

const DEFAULTS: AlertPrefs = {
  volume: 0.5,
  tones: { request: "bell", ready: "chime", cancelled: "beep" },
  vibrate: true,
  autoClear: 30,
};

function read(): AlertPrefs {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || "null");
    if (!raw || typeof raw !== "object") return DEFAULTS;
    const volume = Number(raw.volume);
    return {
      volume: Number.isFinite(volume) && volume >= 0 && volume <= 1 ? volume : DEFAULTS.volume,
      tones: {
        request: typeof raw.tones?.request === "string" ? raw.tones.request : DEFAULTS.tones.request,
        ready: typeof raw.tones?.ready === "string" ? raw.tones.ready : DEFAULTS.tones.ready,
        cancelled: typeof raw.tones?.cancelled === "string" ? raw.tones.cancelled : DEFAULTS.tones.cancelled,
      },
      vibrate: raw.vibrate !== false,
      autoClear: AUTO_CLEAR_CHOICES.some((c) => c.minutes === raw.autoClear) ? raw.autoClear : DEFAULTS.autoClear,
    };
  } catch {
    return DEFAULTS;
  }
}

let current = read();
const listeners = new Set<() => void>();

export function getAlertPrefs(): AlertPrefs {
  return current;
}

/** Saved on this device only: every phone and till picks its own sound. */
export function setAlertPrefs(patch: Partial<Omit<AlertPrefs, "tones">> & { tones?: Partial<AlertPrefs["tones"]> }) {
  current = { ...current, ...patch, tones: { ...current.tones, ...patch.tones } };
  try {
    localStorage.setItem(KEY, JSON.stringify(current));
  } catch {
    // Not saved: it lasts until the page is closed.
  }
  listeners.forEach((l) => l());
}

export function useAlertPrefs(): AlertPrefs {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getAlertPrefs,
    getAlertPrefs,
  );
}
