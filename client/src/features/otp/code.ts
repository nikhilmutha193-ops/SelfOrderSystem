/** A sign-in code is 6 letters and digits. The page shows it as `K7M-2QX`. */
export const CODE_LENGTH = 6;

/** What is typed or pasted, made into the shape of a code: upper case, letters and digits only, a dash after three. */
export function formatTypedCode(raw: string): string {
  const clean = raw.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, CODE_LENGTH);
  return clean.length > 3 ? `${clean.slice(0, 3)}-${clean.slice(3)}` : clean;
}

export function isCompleteCode(value: string): boolean {
  return value.replace(/[^A-Z0-9]/gi, "").length === CODE_LENGTH;
}

/** The owner's master key is 16 letters and digits, shown as `ABCD-EFGH-JKLM-NPQR`. */
export const MASTER_KEY_LENGTH = 16;

export function formatTypedMasterKey(raw: string): string {
  const clean = raw.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, MASTER_KEY_LENGTH);
  return clean.match(/.{1,4}/g)?.join("-") ?? "";
}

export function isCompleteMasterKey(value: string): boolean {
  return value.replace(/[^A-Z0-9]/gi, "").length === MASTER_KEY_LENGTH;
}

export const VALID_FOR = [
  { minutes: 15, label: "15 minutes" },
  { minutes: 60, label: "1 hour" },
  { minutes: 8 * 60, label: "8 hours" },
  { minutes: 24 * 60, label: "24 hours" },
  { minutes: 7 * 24 * 60, label: "7 days" },
] as const;

export const AREA_LABELS: Record<string, string> = {
  admin: "Admin portal",
  cashier: "Cashier (POS)",
  captain: "Captain app",
  inventory: "Inventory",
  chef: "Kitchen",
};
