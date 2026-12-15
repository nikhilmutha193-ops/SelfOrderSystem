import { useQuery } from "@tanstack/react-query";

import { analyticsApi } from "./api";

export function useMenuEngineering(from: string, to: string) {
  return useQuery({
    queryKey: ["analytics", "menu-engineering", from, to],
    queryFn: () => analyticsApi.menuEngineering(from, to),
  });
}
