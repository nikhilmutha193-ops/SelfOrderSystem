import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { tablesApi, type QrLocationInput } from "./api";

const KEY = ["tables", "qr-location"] as const;

export function useQrLocation() {
  return useQuery({ queryKey: KEY, queryFn: tablesApi.qrLocation });
}

export function useSaveQrLocation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: QrLocationInput) => tablesApi.saveQrLocation(input),
    onSuccess: (data) => qc.setQueryData(KEY, data),
  });
}
