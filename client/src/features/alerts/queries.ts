import { useQuery } from "@tanstack/react-query";

import { POLL } from "../../shared/api/queryClient";
import { alertsApi } from "./api";

/** Under the "orders" key so that anything that changes an order (served, cancelled...) refreshes the bell at once. */
export const alertKeys = { list: ["orders", "pos-alerts"] as const };

/** Polls in a hidden tab too, so a ready dish or a table asking still makes its sound. */
export function useStaffAlerts(enabled = true) {
  return useQuery({
    queryKey: alertKeys.list,
    queryFn: alertsApi.list,
    enabled,
    refetchInterval: POLL.notifications,
    refetchIntervalInBackground: true,
  });
}
