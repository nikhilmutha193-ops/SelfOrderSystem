import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { smsApi, type SmsTextChange } from "./api";

export const smsKeys = { texts: ["sms", "texts"] as const, campaignTemplates: ["sms", "campaignTemplates"] as const };

export const useSmsTexts = () => useQuery({ queryKey: smsKeys.texts, queryFn: smsApi.texts });

export function useSaveSmsTexts() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (change: SmsTextChange) => smsApi.saveTexts(change),
    onSuccess: (data) => {
      queryClient.setQueryData(smsKeys.texts, data);
      // The birthday wish is the same setting the Customers page shows.
      void queryClient.invalidateQueries({ queryKey: ["customers", "birthdaySmsSettings"] });
      void queryClient.invalidateQueries({ queryKey: ["audit"] });
    },
  });
}

/** Saved campaign templates (Restaurant Settings access); `enabled` false skips the call for logins without it. */
export const useCampaignTemplates = (enabled = true) =>
  useQuery({ queryKey: smsKeys.campaignTemplates, queryFn: smsApi.campaignTemplates, enabled });

function useTemplateMutation<TInput, TResult>(mutationFn: (input: TInput) => Promise<TResult>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: smsKeys.campaignTemplates });
      // The Customers page picks from the same list.
      void queryClient.invalidateQueries({ queryKey: ["customers", "smsTemplates"] });
    },
  });
}

export const useCreateCampaignTemplate = () => useTemplateMutation(smsApi.createCampaignTemplate);
export const useUpdateCampaignTemplate = () => useTemplateMutation(smsApi.updateCampaignTemplate);
export const useDeleteCampaignTemplate = () => useTemplateMutation(smsApi.deleteCampaignTemplate);
