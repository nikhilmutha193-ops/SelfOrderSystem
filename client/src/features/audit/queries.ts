import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { auditApi, type AuditQuery } from "./api";

export const auditKeys = {
  all: ["audit"] as const,
  list: (query: AuditQuery) => ["audit", "list", query] as const,
};

export function useAudit(query: AuditQuery) {
  return useQuery({
    queryKey: auditKeys.list(query),
    queryFn: () => auditApi.list(query),
    // Keep the rows on screen while a filter or period change loads.
    placeholderData: (previous) => previous,
  });
}

function useAuditMutation<TVars, TData>(fn: (vars: TVars) => Promise<TData>) {
  const queryClient = useQueryClient();
  return useMutation({ mutationFn: fn, onSuccess: () => queryClient.invalidateQueries({ queryKey: auditKeys.all }) });
}

export const useBackUpDays = () => useAuditMutation(({ from, to }: { from: string; to: string }) => auditApi.backUp(from, to));

export const useRestoreFile = () => useAuditMutation((file: unknown) => auditApi.restoreFile(file));

export const useRestoreDay = () => useAuditMutation((date: string) => auditApi.restoreDay(date));
