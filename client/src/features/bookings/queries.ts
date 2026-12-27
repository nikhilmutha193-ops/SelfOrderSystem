import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { bookingsApi, type BrowseParams } from "./api";

export const bookingKeys = {
  all: ["bookings"] as const,
  settings: ["bookings", "settings"] as const,
  availability: (date: string) => ["bookings", "availability", date] as const,
  list: (date?: string) => ["bookings", "list", date ?? "today"] as const,
  pos: ["bookings", "pos"] as const,
  alerts: ["bookings", "alerts"] as const,
};

/** Requests, Upcoming and History on the admin Bookings page; refreshed every minute. */
export function useBookingsBrowse(params: BrowseParams) {
  return useQuery({
    queryKey: ["bookings", "browse", params],
    queryFn: () => bookingsApi.browse(params),
    refetchInterval: 60_000,
    placeholderData: keepPreviousData,
  });
}

/** Texting new booking requests to the restaurant's phones (Bookings → Settings). */
export function useBookingAlerts() {
  return useQuery({ queryKey: bookingKeys.alerts, queryFn: bookingsApi.alerts });
}

function useAlertsMutation<T>(fn: (input: T) => Promise<import("./api").BookingAlerts>) {
  const queryClient = useQueryClient();
  return useMutation({ mutationFn: fn, onSuccess: (data) => queryClient.setQueryData(bookingKeys.alerts, data) });
}

export const useSetBookingAlertsEnabled = () => useAlertsMutation(bookingsApi.setAlertsEnabled);
export const useAddBookingAlertMobile = () => useAlertsMutation(bookingsApi.addAlertMobile);
export const useRemoveBookingAlertMobile = () => useAlertsMutation(bookingsApi.removeAlertMobile);
export function useTestBookingAlert() {
  return useMutation({ mutationFn: bookingsApi.testAlert });
}

/** The admin header's bookings icon, refreshed every minute. */
export function useBookingSummary(enabled = true) {
  return useQuery({ queryKey: ["bookings", "summary"], queryFn: bookingsApi.summary, refetchInterval: 60_000, enabled });
}

/** The POS Bookings list, refreshed every 30 seconds while the screen is shown. */
export function usePosBookings(enabled = true) {
  return useQuery({ queryKey: bookingKeys.pos, queryFn: bookingsApi.posList, refetchInterval: 30_000, enabled });
}

export function useSeatFromPos() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: bookingsApi.posSeat,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: bookingKeys.all });
      void queryClient.invalidateQueries({ queryKey: ["orders", "pos-floor"] });
    },
  });
}

export function useBookingSettings() {
  return useQuery({ queryKey: bookingKeys.settings, queryFn: bookingsApi.settings });
}

export function useSaveBookingSettings() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: bookingsApi.saveSettings,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: bookingKeys.all }),
  });
}

export function useBookingAvailability(date: string) {
  return useQuery({ queryKey: bookingKeys.availability(date), queryFn: () => bookingsApi.availability(date) });
}

export function useBookings(date?: string) {
  return useQuery({ queryKey: bookingKeys.list(date), queryFn: () => bookingsApi.list(date) });
}

export function useTablesForBooking(id: string | null) {
  return useQuery({
    queryKey: ["bookings", "tables", id],
    queryFn: () => bookingsApi.tablesForBooking(id!),
    enabled: !!id,
  });
}

function useBookingMutation<TInput, TResult>(mutationFn: (input: TInput) => Promise<TResult>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: bookingKeys.all });
      // The POS map shows confirmed bookings as Reserved.
      void queryClient.invalidateQueries({ queryKey: ["orders", "pos-floor"] });
    },
  });
}

export function useCreateBooking() {
  return useBookingMutation(bookingsApi.create);
}

export function useConfirmBooking() {
  return useBookingMutation(bookingsApi.confirm);
}

export function useCancelBooking() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: bookingsApi.cancel,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: bookingKeys.all });
      // A cancelled booking no longer shows its table as Reserved on the POS map.
      void queryClient.invalidateQueries({ queryKey: ["orders", "pos-floor"] });
    },
  });
}

export function useSeatBooking() {
  return useBookingMutation(bookingsApi.seat);
}

export function useNoShowBooking() {
  return useBookingMutation(bookingsApi.noShow);
}
