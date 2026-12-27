import { HttpError } from "./httpError";
import { logger } from "./logger";

/** The QR sign-in location check (Tables page): where the restaurant is and how far from it a guest may be. */
export interface QrLocationCheck {
  enabled: boolean;
  lat: number | null;
  lng: number | null;
  radiusMeters: number;
}

export const QR_RADIUS_MIN = 20;
export const QR_RADIUS_MAX = 2000;
export const QR_RADIUS_DEFAULT = 100;
/** A reading rougher than this (the phone's own accuracy, in metres) is not good enough to decide. */
export const MAX_ACCURACY_METERS = 500;
/** GPS drifts: a reading counts as inside when within the distance plus its accuracy, up to this much. */
export const DRIFT_MARGIN_METERS = 50;

export interface GuestLocation {
  lat: number;
  lng: number;
  accuracy?: number;
}

/** Great-circle distance in metres between two points (haversine). */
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

export const isLatitude = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= -90 && v <= 90;
export const isLongitude = (v: unknown): v is number =>
  typeof v === "number" && Number.isFinite(v) && v >= -180 && v <= 180;

/** Reads `{ lat, lng, accuracy? }` from a request body, or null when it is missing or not a real position. */
export function parseGuestLocation(value: unknown): GuestLocation | null {
  if (!value || typeof value !== "object") return null;
  const { lat, lng, accuracy } = value as Record<string, unknown>;
  if (!isLatitude(lat) || !isLongitude(lng)) return null;
  const acc = typeof accuracy === "number" && Number.isFinite(accuracy) && accuracy >= 0 ? accuracy : undefined;
  return { lat, lng, accuracy: acc };
}

/** Whether the check applies: switched on and a restaurant location is saved. */
export function locationCheckActive(check: Partial<QrLocationCheck> | null | undefined): check is QrLocationCheck {
  return !!check?.enabled && isLatitude(check.lat) && isLongitude(check.lng);
}

/**
 * Throws unless the guest's phone is near enough to the restaurant. The answers carry `location`
 * (`required`, `imprecise` or `too_far`) so the sign-in page knows to ask for the location again.
 */
export function assertGuestNearby(check: QrLocationCheck, raw: unknown): { distance: number } {
  const guest = parseGuestLocation(raw);
  if (!guest) {
    throw new HttpError(400, "Share your location to sign in with the table QR code.", { location: "required" });
  }
  // Logged without the coordinates, so a "too far" complaint can be understood from the server log.
  const refused = (reason: string, distance?: number) =>
    logger.info("qr sign-in refused by the location check", {
      reason,
      distanceMeters: distance === undefined ? undefined : Math.round(distance),
      accuracyMeters: guest.accuracy,
      radiusMeters: check.radiusMeters,
    });
  if (guest.accuracy !== undefined && guest.accuracy > MAX_ACCURACY_METERS) {
    refused("imprecise");
    throw new HttpError(
      400,
      `Your location isn't precise enough (about ${formatDistance(guest.accuracy)}). Turn on precise location and try again.`,
      { location: "imprecise" }
    );
  }
  const distance = distanceMeters({ lat: check.lat!, lng: check.lng! }, guest);
  const margin = Math.min(guest.accuracy ?? 0, DRIFT_MARGIN_METERS);
  if (distance > check.radiusMeters + margin) {
    refused("too_far", distance);
    throw new HttpError(
      403,
      `You seem to be about ${formatDistance(distance)} from the restaurant. Please scan the QR code at your table.`,
      { location: "too_far" }
    );
  }
  return { distance };
}
