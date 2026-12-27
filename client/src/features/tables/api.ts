import { api } from "../../shared/api/client";

/** The QR sign-in location check (Tables page). */
export interface QrLocationSettings {
  enabled: boolean;
  lat: number | null;
  lng: number | null;
  radiusMeters: number;
  /** How precise the reading was that the location was saved from (metres); null when it was typed. */
  accuracyMeters?: number | null;
  /** On and a location is saved, so QR sign-ins are checked. */
  active: boolean;
  updatedByName: string;
  updatedAt: string | null;
  limits: { min: number; max: number; default: number };
}

export type QrLocationInput = Partial<Pick<QrLocationSettings, "enabled" | "lat" | "lng" | "radiusMeters" | "accuracyMeters">>;

export const tablesApi = {
  qrLocation: () => api.get<QrLocationSettings>("/tables/qr-location").then((r) => r.data),
  saveQrLocation: (input: QrLocationInput) =>
    api.put<QrLocationSettings>("/tables/qr-location", input).then((r) => r.data),
};
