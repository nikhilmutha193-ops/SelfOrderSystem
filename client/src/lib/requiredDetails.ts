import { useEffect, useState } from "react";

import { api } from "../shared/api/client";
import type { RequiredDetails, TableLoginSettings } from "./types";

export const DEFAULT_REQUIRED_DETAILS: RequiredDetails = { name: true, phone: false, members: true, birthday: false };

let cached: { at: number; value: RequiredDetails } | null = null;

/**
 * The details the admin asks before the first order of a table (Tables page: name, number of members, phone, date of
 * birth), for staff screens: the POS and the captain app follow the same switches as the guest's own sign-in.
 * Cached for a minute.
 */
export async function loadRequiredDetails(): Promise<RequiredDetails> {
  if (cached && Date.now() - cached.at < 60_000) return cached.value;
  try {
    const res = await api.get<{ tableLoginSettings?: TableLoginSettings }>("/restaurant/public");
    const value = { ...DEFAULT_REQUIRED_DETAILS, ...(res.data.tableLoginSettings?.requiredDetails ?? {}) };
    cached = { at: Date.now(), value };
    return value;
  } catch {
    return DEFAULT_REQUIRED_DETAILS;
  }
}

export function useRequiredDetails(): RequiredDetails {
  const [required, setRequired] = useState<RequiredDetails>(cached?.value ?? DEFAULT_REQUIRED_DETAILS);
  useEffect(() => {
    let live = true;
    void loadRequiredDetails().then((value) => {
      if (live) setRequired(value);
    });
    return () => {
      live = false;
    };
  }, []);
  return required;
}
