/** Why this browser can't share its location at all, before even asking (null when it can). */
export type LocationBlock = "insecure" | "unsupported" | "in-app";

/** Browsers inside other apps (WhatsApp, Instagram, Facebook, the Google app, Android web views) often block location. */
export function inAppBrowser(ua = typeof navigator === "undefined" ? "" : navigator.userAgent): boolean {
  return /FBAN|FBAV|FB_IAB|Instagram|WhatsApp|Line\/|Snapchat|GSA\/|; wv\)|MicroMessenger/i.test(ua);
}

export function locationBlock(): LocationBlock | null {
  if (typeof window !== "undefined" && !window.isSecureContext) return "insecure";
  if (typeof navigator === "undefined" || !("geolocation" in navigator)) return "unsupported";
  return null;
}

export function blockText(block: LocationBlock): string {
  if (block === "insecure") {
    return "This page was opened on http://, and phones only share their location with a secure https:// page. Open the restaurant's https link, or ask our staff.";
  }
  if (block === "unsupported") return "This browser can't share its location. Open the link in Chrome or Safari.";
  return "This page is open inside another app, which may not share your location. Open it in Chrome or Safari (menu ⋮ or Share → Open in browser).";
}

/** A reading of the phone's position. */
export interface Reading {
  lat: number;
  lng: number;
  /** Metres, as the phone reports it. */
  accuracy: number;
}

const toReading = (pos: GeolocationPosition): Reading => ({
  lat: pos.coords.latitude,
  lng: pos.coords.longitude,
  accuracy: Math.round(pos.coords.accuracy),
});

function once(options: PositionOptions): Promise<GeolocationPosition> {
  return new Promise((resolve, reject) => navigator.geolocation.getCurrentPosition(resolve, reject, options));
}

/**
 * Reads the phone's position as well as it can within `maxWaitMs`: it listens to the precise (GPS) readings and keeps
 * the best one, stopping early once one is within `goodEnoughMeters`. When no precise reading comes (indoors the GPS
 * can time out, or the phone has no GPS) it falls back to a normal reading, also one from the last minute.
 * Rejects with the GeolocationPositionError (or an Error) when nothing can be read.
 */
export function readBestPosition({
  goodEnoughMeters = 50,
  maxWaitMs = 12_000,
}: { goodEnoughMeters?: number; maxWaitMs?: number } = {}): Promise<Reading> {
  const block = locationBlock();
  if (block) return Promise.reject(new Error(blockText(block)));
  return new Promise((resolve, reject) => {
    let best: Reading | null = null;
    let done = false;
    let watchId: number | null = null;
    const finish = (result: Reading | null, error?: unknown) => {
      if (done) return;
      done = true;
      if (watchId != null) navigator.geolocation.clearWatch(watchId);
      clearTimeout(timer);
      if (result) resolve(result);
      else reject(error);
    };
    const fallback = (error: unknown) => {
      // A refusal is final; anything else (no fix, too slow) gets one try at a normal reading.
      if ((error as GeolocationPositionError)?.code === 1) return finish(null, error);
      once({ enableHighAccuracy: false, timeout: 15_000, maximumAge: 60_000 })
        .then((pos) => finish(toReading(pos)))
        .catch((err) => finish(null, err));
    };
    const timer = setTimeout(() => {
      if (best) return finish(best);
      if (watchId != null) navigator.geolocation.clearWatch(watchId);
      watchId = null;
      fallback({ code: 3 });
    }, maxWaitMs);
    watchId = navigator.geolocation.watchPosition(
      (pos) => {
        const reading = toReading(pos);
        if (!best || reading.accuracy < best.accuracy) best = reading;
        if (best.accuracy <= goodEnoughMeters) finish(best);
      },
      (err) => {
        if (best) return finish(best);
        if (watchId != null) navigator.geolocation.clearWatch(watchId);
        watchId = null;
        clearTimeout(timer);
        fallback(err);
      },
      { enableHighAccuracy: true, timeout: maxWaitMs, maximumAge: 0 },
    );
  });
}

/** The phone's position, read with high accuracy (kept for callers that need one quick reading). */
export function readPosition(): Promise<GeolocationPosition> {
  const block = locationBlock();
  if (block) return Promise.reject(new Error(blockText(block)));
  return once({ enableHighAccuracy: true, timeout: 15000, maximumAge: 0 });
}

/** A short message for a location that could not be read. */
export function positionErrorText(err: unknown, forGuest = false): string {
  const block = locationBlock();
  if (block) return blockText(block);
  const code = (err as GeolocationPositionError | undefined)?.code;
  if (code === 1) {
    const inApp = inAppBrowser() ? ` ${blockText("in-app")}` : "";
    return forGuest
      ? `Location permission was refused. Allow location for this site in your browser settings (the lock icon next to the address) and make sure location is on for the browser in your phone's settings, then press Share location again.${inApp}`
      : "Location permission was refused. Allow location for this site in the browser, or type the coordinates.";
  }
  if (code === 2) return "Your phone couldn't find its location. Turn on location (GPS) and try again.";
  if (code === 3) return "Finding your location took too long. Move near a window or turn on precise location, then try again.";
  return (err as Error)?.message || "The location could not be read.";
}

/** Great-circle distance in metres (haversine), the same as the server's. */
export function distanceMeters(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const R = 6_371_000;
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** "350 m" / "1.2 km". */
export function formatDistance(meters: number): string {
  if (meters < 1000) return `${Math.max(10, Math.round(meters / 10) * 10)} m`;
  return `${(meters / 1000).toFixed(meters < 10_000 ? 1 : 0)} km`;
}
