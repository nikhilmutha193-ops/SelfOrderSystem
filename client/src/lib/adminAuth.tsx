import axios from "axios";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { Navigate } from "react-router-dom";

import { activateStoredAuth, api, getStoredToken } from "../shared/api/client";

export type ModuleKey = keyof typeof MODULES;

export type PermissionLevel = "view" | "edit";

/** Which sign-in page a login belongs to: admins use any page, a cashier, captain or inventory manager only their own. */
export type LoginArea = "admin" | "cashier" | "captain" | "inventory";

export const LOGIN_AREA_LABELS: Record<LoginArea, string> = {
  admin: "Admin portal (any page)",
  cashier: "Cashier page (POS only)",
  captain: "Captain app only",
  inventory: "Inventory page only",
};

export interface AdminProfile {
  id: string;
  username: string;
  isOwner: boolean;
  loginArea?: LoginArea;
  /** Sign-in codes (OTP) are allowed for this login; only the Admin Users list returns it. */
  otpEnabled?: boolean;
  permissions: Partial<Record<ModuleKey, PermissionLevel>>;
}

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

export const MODULE_KEYS = Object.keys(MODULES) as ModuleKey[];

const AdminContext = createContext<{ profile: AdminProfile | null; loading: boolean }>({
  profile: null,
  loading: true,
});

const PROFILE_CACHE = "selforder_admin_profile";

function cachedProfile(): AdminProfile | null {
  try {
    if (!getStoredToken("admin")) return null;
    const raw = localStorage.getItem(PROFILE_CACHE);
    return raw ? (JSON.parse(raw) as AdminProfile) : null;
  } catch {
    return null;
  }
}

function unreachable(err: unknown) {
  if (!axios.isAxiosError(err)) return false;
  const status = err.response?.status;
  return status === undefined || status === 429 || status >= 500;
}

export function AdminProfileProvider({ children }: { children: ReactNode }) {
  const [profile, setProfile] = useState<AdminProfile | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    activateStoredAuth("admin");
    api
      .get<AdminProfile>("/auth/admin/me")
      .then((res) => {
        setProfile(res.data);
        try {
          localStorage.setItem(PROFILE_CACHE, JSON.stringify(res.data));
        } catch {
          return;
        }
      })
      .catch((err) => setProfile(unreachable(err) ? cachedProfile() : null))
      .finally(() => setLoading(false));
  }, []);

  return <AdminContext.Provider value={{ profile, loading }}>{children}</AdminContext.Provider>;
}

export function useAdmin() {
  return useContext(AdminContext);
}

export function can(profile: AdminProfile | null, module: ModuleKey, level: PermissionLevel = "view"): boolean {
  if (!profile) return false;
  if (profile.isOwner) return true;
  const granted = profile.permissions?.[module];
  if (!granted) return false;
  return level === "view" ? true : granted === "edit";
}

export function useCanEdit(module: ModuleKey): boolean {
  const { profile } = useAdmin();
  return can(profile, module, "edit");
}

const HOME_ROUTES: { module: ModuleKey; to: string }[] = [
  { module: "dashboard", to: "/admin/dashboard" },
  // Staff who work on the floor go straight to their app after signing in.
  { module: "captain", to: "/captain" },
  { module: "pos", to: "/pos" },
  { module: "orders", to: "/admin/orders?type=dine-in" },
  { module: "kot", to: "/admin/kot" },
  { module: "messages", to: "/admin/messages" },
  { module: "inventory", to: "/admin/inventory" },
  { module: "foodItems", to: "/admin/food-items" },
  { module: "tables", to: "/admin/tables" },
  { module: "categories", to: "/admin/categories" },
  { module: "subcategories", to: "/admin/subcategories" },
  { module: "chefs", to: "/admin/chefs" },
  { module: "team", to: "/admin/team" },
  { module: "awards", to: "/admin/awards" },
  { module: "coupons", to: "/admin/coupons" },
  { module: "reviews", to: "/admin/reviews" },
  { module: "settings", to: "/admin/settings" },
  { module: "landing", to: "/admin/landing" },
  { module: "backup", to: "/admin/backup" },
  { module: "admins", to: "/admin/admins" },
];

/** Where a cashier, captain or inventory login belongs: it never uses the admin pages. Admin logins have no such home. */
export function staffHome(profile: AdminProfile | null): string | null {
  if (!profile || profile.isOwner) return null;
  if (profile.loginArea === "cashier") return "/pos";
  if (profile.loginArea === "captain") return "/captain";
  // Without Inventory access there is no app to go to (that would bounce back and forth), so it stays in the admin pages.
  if (profile.loginArea === "inventory") return can(profile, "inventory") ? "/inventory" : null;
  return null;
}

export function AdminHomeRedirect() {
  const { profile, loading } = useAdmin();
  if (loading) return null;
  const home = staffHome(profile);
  if (home) return <Navigate to={home} replace />;
  const first = HOME_ROUTES.find((route) => can(profile, route.module));
  return <Navigate to={first ? first.to : "/admin/change-password"} replace />;
}

export function RequireModule({ module, children }: { module: ModuleKey; children: ReactNode }) {
  const { profile, loading } = useAdmin();
  if (loading) return null;
  if (!can(profile, module)) return <Navigate to="/admin/no-access" replace />;
  return <>{children}</>;
}
