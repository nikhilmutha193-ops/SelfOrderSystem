import { Ban, Bell, ConciergeBell, MessageCircle, Settings2, Trash2, TriangleAlert, Volume2, VolumeX, X, type LucideIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import type { StaffAlert } from "../../../lib/types";
import { NOTIFICATION_TONES, playTone, unlockAudio } from "../../../shared/sound";
import { Select, Switch } from "../../../shared/ui/ui";
import {
  ALERT_LABEL,
  AUTO_CLEAR_CHOICES,
  SILENT,
  autoClearLabel,
  setAlertPrefs,
  useAlertPrefs,
  type AlertKind,
} from "../prefs";
import { useStaffAlerts } from "../queries";
import { useAlertFeed } from "../useAlertFeed";

const KINDS: Record<AlertKind, { icon: LucideIcon; tint: string }> = {
  request: { icon: MessageCircle, tint: "bg-amber-100 text-amber-700" },
  ready: { icon: ConciergeBell, tint: "bg-green-100 text-green-700" },
  cancelled: { icon: Ban, tint: "bg-red-100 text-red-700" },
};

const KIND_ORDER: AlertKind[] = ["request", "ready", "cancelled"];

function ago(iso: string, now: number): string {
  const minutes = Math.max(0, Math.round((now - new Date(iso).getTime()) / 60_000));
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours} h` : `${Math.floor(hours / 24)} d`;
}

/**
 * The bell in the POS and captain headers: dishes ready to serve for a table, orders and dishes that were cancelled
 * after the kitchen had them, and tables asking for something. New ones pop up and sound (the tone of each kind is
 * chosen in the panel, on this device); the badge counts what has not been read. `onOpen` is told which one was
 * tapped so the screen can take the person to that table.
 */
export function AlertBell({
  onOpen,
  accept,
  suppress,
}: {
  onOpen: (alert: StaffAlert) => void;
  /** Keeps only what this screen cares about (a captain's own tables). */
  accept?: (alert: StaffAlert) => boolean;
  /** Alerts the screen is already showing: they count as read and make no sound. */
  suppress?: (alert: StaffAlert) => boolean;
}) {
  const query = useStaffAlerts();
  const feed = useAlertFeed(query.data, { accept, suppress });
  // The list could not be loaded at all (an older server has no such route, or it cannot be reached): say so, so an
  // error is not mistaken for "nothing to show".
  const failed = query.isError && !query.data;
  const failedStatus = (query.error as { response?: { status?: number } } | null)?.response?.status;
  const prefs = useAlertPrefs();
  const [open, setOpen] = useState(false);
  const [tuning, setTuning] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [top, setTop] = useState(60);
  const buttonRef = useRef<HTMLButtonElement>(null);

  // Browsers keep sound off until the page was touched once.
  useEffect(() => {
    const unlock = () => unlockAudio();
    window.addEventListener("pointerdown", unlock, { once: true });
    window.addEventListener("keydown", unlock, { once: true });
    return () => {
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("keydown", unlock);
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("keydown", onKey);
    return () => {
      clearInterval(timer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  function toggle() {
    if (!open) {
      const rect = buttonRef.current?.getBoundingClientRect();
      if (rect) setTop(Math.round(rect.bottom + 8));
      setNow(Date.now());
    }
    setOpen((v) => !v);
  }

  function choose(alert: StaffAlert) {
    feed.markRead([alert.key]);
    setOpen(false);
    onOpen(alert);
  }

  const tones = [{ id: SILENT, label: "Silent" }, ...NOTIFICATION_TONES];

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        aria-label={feed.unread > 0 ? `Notifications, ${feed.unread} new` : "Notifications"}
        aria-expanded={open}
        onClick={toggle}
        className="relative inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-slate-300 hover:bg-slate-800 hover:text-white"
      >
        <Bell size={18} aria-hidden="true" />
        {failed && (
          <span
            className="absolute -top-0.5 -right-0.5 h-3 w-3 rounded-full bg-amber-400 ring-2 ring-slate-900"
            title="Notifications could not be loaded"
          />
        )}
        {feed.unread > 0 && (
          <span className="absolute -top-0.5 -right-0.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-red-600 px-1 text-[11px] leading-none font-bold text-white ring-2 ring-slate-900">
            {feed.unread > 99 ? "99+" : feed.unread}
          </span>
        )}
      </button>

      {open &&
        createPortal(
          <>
            <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
            <div
              role="dialog"
              aria-label="Notifications"
              style={{ top, maxHeight: `calc(100dvh - ${top + 12}px)` }}
              className="ui-scrollbar fixed inset-x-3 z-50 flex flex-col overflow-y-auto rounded-xl border border-slate-200 bg-white shadow-pop animate-pop-in sm:inset-x-auto sm:right-3 sm:w-96"
            >
              <div className="sticky top-0 z-10 flex items-center justify-between gap-2 border-b border-slate-100 bg-white px-4 py-3">
                <p className="text-sm font-semibold text-slate-900">Notifications</p>
                <div className="flex items-center gap-0.5">
                  <button
                    type="button"
                    onClick={() => feed.markRead(feed.visible.map((a) => a.key))}
                    disabled={feed.unread === 0}
                    className="rounded-lg px-2 py-1.5 text-xs font-semibold text-orange-700 hover:bg-orange-50 disabled:text-slate-400 disabled:hover:bg-transparent"
                  >
                    Mark read
                  </button>
                  <button
                    type="button"
                    aria-label="Clear all notifications"
                    title="Clear all notifications"
                    onClick={() => feed.clear(feed.visible.map((a) => a.key))}
                    disabled={feed.visible.length === 0}
                    className="inline-flex h-9 items-center gap-1 rounded-lg px-2 text-xs font-semibold text-red-700 hover:bg-red-50 disabled:text-slate-400 disabled:hover:bg-transparent"
                  >
                    <Trash2 size={15} aria-hidden="true" />
                    Clear
                  </button>
                  <button
                    type="button"
                    aria-label="Alert sounds and auto-clear"
                    title="Alert sounds and auto-clear"
                    aria-pressed={tuning}
                    onClick={() => setTuning((v) => !v)}
                    className={`inline-flex h-9 w-9 items-center justify-center rounded-lg ${
                      tuning ? "bg-orange-100 text-orange-700" : "text-slate-500 hover:bg-slate-100"
                    }`}
                  >
                    <Settings2 size={16} aria-hidden="true" />
                  </button>
                </div>
              </div>

              {tuning && (
                <div className="border-b border-slate-100 bg-slate-50 px-4 py-3">
                  <div className="flex items-center gap-2">
                    {prefs.volume <= 0 ? (
                      <VolumeX size={18} className="shrink-0 text-slate-500" aria-hidden="true" />
                    ) : (
                      <Volume2 size={18} className="shrink-0 text-slate-500" aria-hidden="true" />
                    )}
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.05}
                      value={prefs.volume}
                      onChange={(e) => setAlertPrefs({ volume: Number(e.target.value) })}
                      aria-label="Alert volume"
                      className="min-w-0 flex-1 accent-orange-600"
                    />
                    <span className="w-10 text-right text-xs text-slate-500 tabular-nums">
                      {prefs.volume <= 0 ? "Mute" : `${Math.round(prefs.volume * 100)}%`}
                    </span>
                  </div>
                  <div className="mt-3 flex flex-col gap-2">
                    {KIND_ORDER.map((kind) => (
                      <div key={kind} className="flex items-center gap-2">
                        <span className="w-28 shrink-0 text-sm text-slate-700">{ALERT_LABEL[kind]}</span>
                        <Select
                          aria-label={`${ALERT_LABEL[kind]} sound`}
                          value={prefs.tones[kind]}
                          onChange={(e) => {
                            setAlertPrefs({ tones: { [kind]: e.target.value } });
                            if (e.target.value !== SILENT) playTone(e.target.value, prefs.volume || 0.5);
                          }}
                        >
                          {tones.map((t) => (
                            <option key={t.id} value={t.id}>
                              {t.label}
                            </option>
                          ))}
                        </Select>
                        <button
                          type="button"
                          aria-label={`Play the ${ALERT_LABEL[kind]} sound`}
                          disabled={prefs.tones[kind] === SILENT}
                          onClick={() => playTone(prefs.tones[kind], prefs.volume || 0.5)}
                          className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-orange-700 hover:bg-orange-50 disabled:text-slate-300 disabled:hover:bg-transparent"
                        >
                          ▶
                        </button>
                      </div>
                    ))}
                  </div>
                  <div className="mt-3">
                    <p className="mb-1.5 text-sm text-slate-700">Clear notifications after</p>
                    <div role="radiogroup" aria-label="Clear notifications after" className="grid grid-cols-4 gap-1.5">
                      {AUTO_CLEAR_CHOICES.map((choice) => {
                        const active = prefs.autoClear === choice.minutes;
                        return (
                          <button
                            key={choice.minutes}
                            type="button"
                            role="radio"
                            aria-checked={active}
                            onClick={() => setAlertPrefs({ autoClear: choice.minutes })}
                            className={`min-h-10 rounded-lg border px-1 text-sm font-medium ${
                              active
                                ? "border-orange-600 bg-orange-600 text-white"
                                : "border-slate-300 bg-white text-slate-700 hover:bg-slate-100"
                            }`}
                          >
                            {choice.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  <div className="mt-3">
                    <Switch
                      id="alert-vibrate"
                      checked={prefs.vibrate}
                      onChange={(vibrate) => setAlertPrefs({ vibrate })}
                      label="Vibrate on phones"
                    />
                  </div>
                  <p className="mt-2 text-xs text-slate-500">Saved on this device. Volume at 0 mutes every alert here. A cleared notification comes back only when something new happens for that table.</p>
                </div>
              )}

              {failed ? (
                <div className="flex items-start gap-3 px-4 py-6 text-sm text-slate-700">
                  <TriangleAlert size={20} className="mt-0.5 shrink-0 text-amber-600" aria-hidden="true" />
                  <div className="min-w-0">
                    <p className="font-semibold text-slate-900">Notifications could not be loaded</p>
                    <p className="mt-1 text-slate-600">
                      {failedStatus === 404
                        ? "This server does not have notifications yet. It needs to be updated to the latest version."
                        : failedStatus === 403
                          ? "This login does not have access to Orders, which notifications need."
                          : "The server could not be reached. This retries by itself."}
                    </p>
                    {failedStatus ? <p className="mt-1 text-xs text-slate-400">Error {failedStatus}</p> : null}
                  </div>
                </div>
              ) : feed.visible.length === 0 ? (
                <div className="px-4 py-8 text-center text-sm text-slate-500">
                  <p>Nothing needs you right now.</p>
                  {feed.expired > 0 && (
                    <p className="mt-2 text-xs text-slate-400">
                      {feed.expired === 1 ? "1 older notification was" : `${feed.expired} older notifications were`} hidden
                      because notifications clear themselves after {autoClearLabel(prefs.autoClear)}.
                    </p>
                  )}
                </div>
              ) : (
                <ul className="divide-y divide-slate-100">
                  {feed.visible.map((alert) => {
                    const { icon: Icon, tint } = KINDS[alert.kind];
                    const unread = !feed.read.has(alert.key);
                    return (
                      <li key={alert.key} className={`flex items-start ${unread ? "bg-orange-50/40" : ""}`}>
                        <button
                          type="button"
                          onClick={() => choose(alert)}
                          className="flex min-w-0 flex-1 items-start gap-3 py-3 pr-1 pl-4 text-left hover:bg-slate-50"
                        >
                          <span className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full ${tint}`}>
                            <Icon size={18} aria-hidden="true" />
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="flex items-baseline justify-between gap-2">
                              <span className={`truncate text-sm text-slate-900 ${unread ? "font-semibold" : "font-medium"}`}>
                                {alert.title}
                              </span>
                              <span className="shrink-0 text-xs text-slate-400 tabular-nums">{ago(alert.at, now)}</span>
                            </span>
                            <span className="block text-xs font-medium text-slate-500">{ALERT_LABEL[alert.kind]}</span>
                            <span className="mt-0.5 line-clamp-2 block text-sm text-slate-600">{alert.detail}</span>
                          </span>
                          {unread && <span className="mt-2 h-2.5 w-2.5 shrink-0 rounded-full bg-orange-600" aria-label="New" />}
                        </button>
                        <button
                          type="button"
                          aria-label={`Clear ${alert.title} ${ALERT_LABEL[alert.kind]}`}
                          title="Clear"
                          onClick={() => feed.clear([alert.key])}
                          className="mt-1.5 mr-1.5 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                        >
                          <X size={16} aria-hidden="true" />
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
              <button
                type="button"
                onClick={() => setTuning(true)}
                className="border-t border-slate-100 px-4 py-2.5 text-left text-xs text-slate-500 hover:bg-slate-50"
              >
                {prefs.autoClear > 0
                  ? `Clears itself after ${autoClearLabel(prefs.autoClear)}. Change`
                  : "Never clears itself. Change"}
              </button>
            </div>
          </>,
          document.body,
        )}

      {feed.toasts.length > 0 &&
        createPortal(
          <div className="pointer-events-none fixed inset-x-0 top-2 z-[60] flex flex-col items-center gap-2 px-3">
            {feed.toasts.map(({ id, alert }) => {
              const { icon: Icon, tint } = KINDS[alert.kind];
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => {
                    feed.dismissToast(id);
                    choose(alert);
                  }}
                  className="pointer-events-auto flex w-full max-w-md items-start gap-3 rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-left shadow-pop animate-pop-in"
                >
                  <span className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full ${tint}`}>
                    <Icon size={16} aria-hidden="true" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-semibold text-slate-900">
                      {alert.title} <span className="font-normal text-slate-500">· {ALERT_LABEL[alert.kind]}</span>
                    </span>
                    <span className="block truncate text-sm text-slate-600">{alert.detail}</span>
                  </span>
                  <span className="shrink-0 text-xs font-medium text-orange-700">Open</span>
                </button>
              );
            })}
          </div>,
          document.body,
        )}
    </>
  );
}
