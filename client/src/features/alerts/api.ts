import type { StaffAlert } from "../../lib/types";
import { api } from "../../shared/api/client";

export const alertsApi = {
  list: () => api.get<{ alerts: StaffAlert[] }>("/pos/alerts").then((res) => res.data.alerts),
};
