import { useQuery } from "@tanstack/react-query";
import { Boxes } from "lucide-react";

import { StaffSignOut } from "../../../components/StaffSignOut";
import { useAdmin } from "../../../lib/adminAuth";
import { api } from "../../../shared/api/client";
import { useStaffTheme } from "../../../shared/theme";
import { ThemeToggleButton } from "../../../shared/ui/ThemeToggle";
import Inventory from "./Inventory";

/**
 * The Inventory app for an inventory manager's own sign-in (`/inventory/login`): the Inventory page on its own, with a
 * small header and Sign out, and none of the admin menus. The data is guarded by the Inventory module on the server.
 */
export default function InventoryApp() {
  useStaffTheme();
  const { profile } = useAdmin();
  const { data } = useQuery({
    queryKey: ["restaurant", "public"],
    queryFn: () => api.get<{ name: string; logoUrl?: string }>("/restaurant/public").then((r) => r.data),
    staleTime: 10 * 60 * 1000,
  });
  const name = data?.name || "Restaurant";

  return (
    <div className="ui-app flex min-h-dvh flex-col bg-canvas">
      <header className="sticky top-0 z-20 flex h-14 shrink-0 items-center gap-3 bg-slate-900 px-3 text-white sm:px-5">
        {data?.logoUrl ? (
          <img src={data.logoUrl} alt="" className="h-8 w-8 shrink-0 rounded-lg object-cover" />
        ) : (
          <Boxes size={20} className="shrink-0 text-orange-400" aria-hidden="true" />
        )}
        <span className="min-w-0 flex-1 truncate text-base font-bold">
          Inventory
          <span className="ml-2 text-sm font-normal text-slate-300">{name}</span>
        </span>
        {profile?.username && <span className="hidden truncate text-sm text-slate-300 sm:block">{profile.username}</span>}
        <ThemeToggleButton />
        <StaffSignOut to="/inventory/login" />
      </header>
      <main className="mx-auto w-full max-w-7xl min-w-0 flex-1 px-3 py-4 pb-8 sm:px-5 sm:py-6">
        <Inventory />
      </main>
    </div>
  );
}
