export type ModuleKey = keyof typeof MODULES;

export type PermissionLevel = "view" | "edit";

export const MODULES = {
  dashboard: "Dashboard",
  categories: "Categories",
  subcategories: "Subcategories",
  foodItems: "Food Items",
  tables: "Tables & QR Codes",
  kot: "Kitchen Queue",
  messages: "Messages",
  chefs: "Chefs",
  orders: "Orders",
  team: "Team",
  awards: "Awards",
  coupons: "Coupons",
  reviews: "Reviews",
  settings: "Restaurant Settings",
  landing: "Landing Page",
  backup: "Backup & Restore",
  admins: "Admin Users",
  analytics: "Analytics",
  audit: "Audit Log",
  dayClose: "Shifts & Day Close",
  printing: "Printers & Stations",
  inventory: "Inventory",
  godown: "Godown (backup store)",
  customers: "Customers & Loyalty",
  bookings: "Table Bookings",
  pos: "POS Billing",
  captain: "Captain App",
  invoices: "Invoices",
  qrCodes: "QR Codes",
  banners: "Offer Banners",
  gst: "GST & Tax",
  kiosks: "Kiosks & Pickup Board",
  refunds: "Refunds",
  displays: "Display Slideshows",
  staff: "Staff & Payroll",
} as const;

/**
 * Pages that used to be covered by another module. Logins saved before these existed (modulesVersion
 * below 2, or below 3 for `godown`) get the parent's level for them, so nobody loses a page; saving a
 * login's access from the Admin Users page makes every level explicit. Except for `godown`, these keys
 * only decide which pages are shown: the data behind them is still protected by the parent module's own
 * checks. `godown` also hides the godown's stock, history and moves from a login that has no access to
 * it (the inventory service checks it with `levelFor`).
 */
export const MODULE_PARENT: Partial<Record<ModuleKey, ModuleKey>> = {
  pos: "orders",
  captain: "orders",
  invoices: "orders",
  qrCodes: "tables",
  banners: "landing",
  refunds: "orders",
  godown: "inventory",
};

/** The modules version in which a child module appeared (2 unless listed): older logins inherit the parent's level. */
const MODULE_SINCE: Partial<Record<ModuleKey, number>> = { godown: 3 };

export const CURRENT_MODULES_VERSION = 3;

export function effectivePermissions(admin: {
  permissions?: Map<string, PermissionLevel>;
  modulesVersion?: number;
}): Record<string, PermissionLevel> {
  const result: Record<string, PermissionLevel> = Object.fromEntries(admin.permissions ?? []);
  const version = admin.modulesVersion ?? 1;
  for (const [child, parent] of Object.entries(MODULE_PARENT)) {
    if (version < (MODULE_SINCE[child as ModuleKey] ?? 2) && !result[child] && result[parent as string]) {
      result[child] = result[parent as string];
    }
  }
  return result;
}

/** What a login may do in a module (the owner may do everything), or null for no access. */
export function levelFor(
  admin: { isOwner?: boolean; permissions?: Map<string, PermissionLevel>; modulesVersion?: number } | null | undefined,
  module: ModuleKey
): PermissionLevel | null {
  if (!admin) return null;
  if (admin.isOwner) return "edit";
  return effectivePermissions(admin)[module] ?? null;
}

export const MODULE_KEYS = Object.keys(MODULES) as ModuleKey[];

export const PERMISSION_LEVELS: PermissionLevel[] = ["view", "edit"];

export function isModuleKey(value: unknown): value is ModuleKey {
  return typeof value === "string" && (MODULE_KEYS as string[]).includes(value);
}

export function isPermissionLevel(value: unknown): value is PermissionLevel {
  return value === "view" || value === "edit";
}

export function sanitizePermissions(input: unknown): Record<string, PermissionLevel> {
  const result: Record<string, PermissionLevel> = {};
  if (!input || typeof input !== "object") return result;
  for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
    if (isModuleKey(key) && isPermissionLevel(value)) result[key] = value;
  }
  return result;
}
