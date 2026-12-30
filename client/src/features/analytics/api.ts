import type { CustomizationOptionsReport, DishesByHourReport, HourRange, MenuEngineeringReport } from "../../lib/types";
import { api } from "../../shared/api/client";

const params = (from: string, to: string, hours: HourRange | null) => ({
  from,
  to,
  ...(hours ? { fromHour: hours.fromHour, toHour: hours.toHour } : {}),
});

export const analyticsApi = {
  menuEngineering: (from: string, to: string, hours: HourRange | null = null) =>
    api
      .get<MenuEngineeringReport>("/analytics/menu-engineering", { params: params(from, to, hours) })
      .then((r) => r.data),
  dishesByHour: (from: string, to: string, hours: HourRange | null = null) =>
    api
      .get<DishesByHourReport>("/analytics/menu-engineering/hourly", { params: params(from, to, hours) })
      .then((r) => r.data),
  customizationOptions: (from: string, to: string, hours: HourRange | null = null) =>
    api
      .get<CustomizationOptionsReport>("/analytics/menu-engineering/options", { params: params(from, to, hours) })
      .then((r) => r.data),
};
