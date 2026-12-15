import type { MenuEngineeringReport } from "../../lib/types";
import { api } from "../../shared/api/client";

export const analyticsApi = {
  menuEngineering: (from: string, to: string) =>
    api
      .get<MenuEngineeringReport>("/analytics/menu-engineering", {
        params: { from, to },
      })
      .then((r) => r.data),
};
