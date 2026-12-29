import type { Booking, BookingAvailabilitySlot, BookingSettings, BookingsForDate, PosBookings, PosSeatResult } from "../../lib/types";
import { api } from "../../shared/api/client";

export interface CreateBookingInput {
  customerName: string;
  phone: string;
  partySize: number;
  bookingDate: string;
  slotStart: string;
  notes?: string;
}

/** The restaurant's own phones that new booking requests are texted to (numbers shown hidden, like ******3210). */
export interface BookingAlerts {
  enabled: boolean;
  maxMobiles: number;
  mobiles: { id: string; mobile: string; name: string; addedByName: string; addedAt: string | null }[];
}

export interface BookingAlertTest {
  results: { mobile: string; name: string; ok: boolean; detail: string }[];
}

export interface BrowseParams {
  view: import("../../lib/types").BookingsView;
  from?: string;
  to?: string;
  status?: string;
  q?: string;
  limit?: number;
}

export const bookingsApi = {
  browse: (params: BrowseParams) =>
    api.get<import("../../lib/types").BookingsBrowse>("/bookings/browse", { params }).then((res) => res.data),
  alerts: () => api.get<BookingAlerts>("/bookings/alerts").then((res) => res.data),
  setAlertsEnabled: (enabled: boolean) => api.put<BookingAlerts>("/bookings/alerts", { enabled }).then((res) => res.data),
  addAlertMobile: (input: { mobile: string; name?: string }) =>
    api.post<BookingAlerts>("/bookings/alerts/mobiles", input).then((res) => res.data),
  removeAlertMobile: (id: string) => api.delete<BookingAlerts>(`/bookings/alerts/mobiles/${id}`).then((res) => res.data),
  testAlert: () => api.post<BookingAlertTest>("/bookings/alerts/test").then((res) => res.data),
  settings: () => api.get<BookingSettings>("/bookings/settings").then((res) => res.data),
  saveSettings: (input: BookingSettings) => api.put<BookingSettings>("/bookings/settings", input).then((res) => res.data),
  availability: (date: string) =>
    api.get<BookingAvailabilitySlot[]>("/bookings/availability", { params: { date } }).then((res) => res.data),
  list: (date?: string) => api.get<BookingsForDate>("/bookings", { params: date ? { date } : undefined }).then((res) => res.data),
  create: (input: CreateBookingInput) => api.post<Booking>("/bookings", input).then((res) => res.data),
  tablesForBooking: (id: string) =>
    api.get<{ tableId: string; code: string; available: boolean }[]>(`/bookings/${id}/tables`).then((res) => res.data),
  confirm: ({ id, tableId }: { id: string; tableId: string }) =>
    api.post<Booking>(`/bookings/${id}/confirm`, { tableId }).then((res) => res.data),
  cancel: ({ id, reason }: { id: string; reason: string }) =>
    api.post<Booking>(`/bookings/${id}/cancel`, { reason }).then((res) => res.data),
  seat: (id: string) => api.post<Booking>(`/bookings/${id}/seat`).then((res) => res.data),
  summary: () =>
    api.get<{ enabled: boolean; today: number; late: boolean; pending: number }>("/bookings/summary").then((res) => res.data),
  /** The POS list (Orders access is enough) and seating from the POS. */
  posList: () => api.get<PosBookings>("/pos/bookings").then((res) => res.data),
  posSeat: ({ id, tableId }: { id: string; tableId?: string }) =>
    api.post<PosSeatResult>(`/pos/bookings/${id}/seat`, tableId ? { tableId } : {}).then((res) => res.data),
  noShow: (id: string) => api.post<Booking>(`/bookings/${id}/no-show`).then((res) => res.data),
};
