import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { can, useAdmin } from "../../lib/adminAuth";
import { inventoryApi, type DateRange } from "./api";

export const inventoryKeys = {
  all: ["inventory"] as const,
  items: ["inventory", "items"] as const,
  ledger: (id: string) => ["inventory", "ledger", id] as const,
  recipes: ["inventory", "recipes"] as const,
  vendors: ["inventory", "vendors"] as const,
  purchases: (range: DateRange) => ["inventory", "purchases", range] as const,
  counts: ["inventory", "counts"] as const,
  countList: (limit: number) => ["inventory", "counts", "list", limit] as const,
  lastCounts: ["inventory", "counts", "latest"] as const,
  disposals: (range: DateRange) => ["inventory", "disposals", range] as const,
  transfers: (range: DateRange) => ["inventory", "transfers", range] as const,
  usage: (range: DateRange) => ["inventory", "usage", range] as const,
  settings: ["inventory", "settings"] as const,
  disposableRules: ["inventory", "disposable-rules"] as const,
};

export const useStockItems = () => useQuery({ queryKey: inventoryKeys.items, queryFn: inventoryApi.items });

export const useLedger = (id: string | null) =>
  useQuery({ queryKey: inventoryKeys.ledger(id ?? ""), queryFn: () => inventoryApi.ledger(id!), enabled: !!id });

export const useRecipes = () => useQuery({ queryKey: inventoryKeys.recipes, queryFn: inventoryApi.recipes });

export const useVendors = () => useQuery({ queryKey: inventoryKeys.vendors, queryFn: inventoryApi.vendors });

export const usePurchases = (range: DateRange) =>
  useQuery({ queryKey: inventoryKeys.purchases(range), queryFn: () => inventoryApi.purchases(range) });

export const useCounts = (limit = 30) =>
  useQuery({ queryKey: inventoryKeys.countList(limit), queryFn: () => inventoryApi.counts(limit), placeholderData: keepPreviousData });

export const useLastCounts = () => useQuery({ queryKey: inventoryKeys.lastCounts, queryFn: inventoryApi.lastCounts });

export const useUsage = (range: DateRange) =>
  useQuery({ queryKey: inventoryKeys.usage(range), queryFn: () => inventoryApi.usage(range) });

export const useDisposals = (range: DateRange) =>
  useQuery({ queryKey: inventoryKeys.disposals(range), queryFn: () => inventoryApi.disposals(range) });

export const useDisposableRules = () =>
  useQuery({ queryKey: inventoryKeys.disposableRules, queryFn: inventoryApi.disposableRules });

export const useInventorySettings = () =>
  useQuery({ queryKey: inventoryKeys.settings, queryFn: inventoryApi.settings });

export const useTransfers = (range: DateRange) =>
  useQuery({ queryKey: inventoryKeys.transfers(range), queryFn: () => inventoryApi.transfers(range) });

/** What this login may do with the godown (set per login under Admin Users → Godown); the owner may do everything. */
export function useGodownAccess(): "none" | "view" | "edit" {
  const { profile } = useAdmin();
  if (can(profile, "godown", "edit")) return "edit";
  return can(profile, "godown") ? "view" : "none";
}

/**
 * Whether the godown (backup store) shows up. It does once it is switched on, and also while any stock is left in it,
 * so switching it off can never hide stock that is still there. A login with no access to the godown never sees it.
 */
export function useGodownOn() {
  const access = useGodownAccess();
  const enabled = useInventorySettings().data?.godown ?? false;
  const items = useStockItems().data;
  return access !== "none" && (enabled || !!items?.some((i) => i.godownOnHand !== 0));
}

function useInventoryMutation<TInput, TResult>(mutationFn: (input: TInput) => Promise<TResult>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn,
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: inventoryKeys.all }),
        queryClient.invalidateQueries({ queryKey: ["dashboard"] }),
        queryClient.invalidateQueries({ queryKey: ["catalog"] }),
      ]),
  });
}

export const useCreateStockItem = () => useInventoryMutation(inventoryApi.createItem);
export const useUpdateStockItem = () => useInventoryMutation(inventoryApi.updateItem);
export const useDeleteStockItem = () => useInventoryMutation(inventoryApi.deleteItem);
export const useMoveStock = () => useInventoryMutation(inventoryApi.move);
export const useSaveRecipe = () => useInventoryMutation(inventoryApi.saveRecipe);
export const useSetDishCost = () => useInventoryMutation(inventoryApi.setDishCost);
export const useCreateVendor = () => useInventoryMutation(inventoryApi.createVendor);
export const useCreatePurchase = () => useInventoryMutation(inventoryApi.createPurchase);
export const useDeletePurchase = () => useInventoryMutation(inventoryApi.deletePurchase);
export const useSyncStock = () => useInventoryMutation(inventoryApi.syncStock);
export const useSaveDisposableRules = () => useInventoryMutation(inventoryApi.saveDisposableRules);
export const useCreateDisposal = () => useInventoryMutation(inventoryApi.createDisposal);
export const useCreateCount = () => useInventoryMutation(inventoryApi.createCount);
export const useSaveInventorySettings = () => useInventoryMutation(inventoryApi.saveSettings);
export const useCreateTransfer = () => useInventoryMutation(inventoryApi.createTransfer);
