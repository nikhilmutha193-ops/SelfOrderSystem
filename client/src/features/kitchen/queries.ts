import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import type { OrderPriority } from "../../lib/types";
import { POLL } from "../../shared/api/queryClient";
import { refreshOrderData } from "../orders/queries";
import { kitchenApi } from "./api";

export const kitchenKeys = {
  queue: (tableId?: string, stationId?: string) => ["kitchen", "queue", tableId ?? "all", stationId ?? "all"] as const,
};

export function useKotQueue(tableId?: string, stationId?: string, enabled = true) {
  return useQuery({
    enabled,
    queryKey: kitchenKeys.queue(tableId, stationId),
    queryFn: () => kitchenApi.queue(tableId, stationId),
    refetchInterval: POLL.kitchenQueue,
    refetchIntervalInBackground: true,
  });
}

function useKitchenMutation<TInput, TResult>(mutationFn: (input: TInput) => Promise<TResult>) {
  const queryClient = useQueryClient();
  return useMutation({ mutationFn, onSuccess: () => refreshOrderData(queryClient) });
}

/** An item id (the whole line moves on), or an item id with how many of its plates. */
type ItemStep = string | { itemId: string; quantity?: number };
const stepArgs = (arg: ItemStep): [string, number | undefined] =>
  typeof arg === "string" ? [arg, undefined] : [arg.itemId, arg.quantity];

export function usePrintKot() {
  return useKitchenMutation((orderId: string) => kitchenApi.printKot(orderId));
}

export function useStartPreparing() {
  return useKitchenMutation((arg: ItemStep) => kitchenApi.startPreparing(...stepArgs(arg)));
}

export function useMarkReady() {
  return useKitchenMutation((arg: ItemStep) => kitchenApi.markReady(...stepArgs(arg)));
}

export function useServeItem() {
  return useKitchenMutation((arg: ItemStep) => kitchenApi.serve(...stepArgs(arg)));
}

export function useSetPriority() {
  return useKitchenMutation(({ orderId, priority, token }: { orderId: string; priority: OrderPriority; token?: number | null }) =>
    kitchenApi.setPriority(orderId, priority, token)
  );
}
