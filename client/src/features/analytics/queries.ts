import { keepPreviousData, useQuery } from "@tanstack/react-query";

import type { HourRange } from "../../lib/types";
import { analyticsApi } from "./api";

const hoursKey = (hours: HourRange | null) => (hours ? `${hours.fromHour}-${hours.toHour}` : "all");

export function useMenuEngineering(from: string, to: string, hours: HourRange | null = null) {
  return useQuery({
    queryKey: ["analytics", "menu-engineering", from, to, hoursKey(hours)],
    queryFn: () => analyticsApi.menuEngineering(from, to, hours),
    placeholderData: keepPreviousData,
  });
}

export function useDishesByHour(from: string, to: string, hours: HourRange | null = null) {
  return useQuery({
    queryKey: ["analytics", "menu-engineering-hourly", from, to, hoursKey(hours)],
    queryFn: () => analyticsApi.dishesByHour(from, to, hours),
    placeholderData: keepPreviousData,
  });
}

export function useCustomizationOptions(from: string, to: string, hours: HourRange | null = null) {
  return useQuery({
    queryKey: ["analytics", "menu-engineering-options", from, to, hoursKey(hours)],
    queryFn: () => analyticsApi.customizationOptions(from, to, hours),
    placeholderData: keepPreviousData,
  });
}
