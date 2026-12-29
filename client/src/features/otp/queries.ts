import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { otpApi, type OtpKind, type SmsLimits } from "./api";

export const otpKeys = {
  all: ["otp"] as const,
  users: ["otp", "users"] as const,
  codes: (kind: OtpKind, id: string) => ["otp", "codes", kind, id] as const,
  masterKey: ["otp", "master-key"] as const,
  smsSettings: ["otp", "sms-settings"] as const,
};

export const useOtpUsers = () => useQuery({ queryKey: otpKeys.users, queryFn: otpApi.users });

export const useOtpCodes = (kind: OtpKind, id: string, enabled: boolean) =>
  useQuery({ queryKey: otpKeys.codes(kind, id), queryFn: () => otpApi.codes(kind, id), enabled });

/** The owner's master key status. Only the owner may ask (everyone else gets a 403), so it is asked for only when `enabled`. */
export const useMasterKey = (enabled: boolean) =>
  useQuery({ queryKey: otpKeys.masterKey, queryFn: otpApi.masterKey, enabled });

/** The owner's Fast2SMS settings (owner only, like the master key). */
export const useSmsSettings = (enabled: boolean) =>
  useQuery({ queryKey: otpKeys.smsSettings, queryFn: otpApi.smsSettings, enabled });

function useOtpMutation<TVars, TData>(fn: (vars: TVars) => Promise<TData>) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: otpKeys.all });
      // The audit log gets a line for each of these.
      void queryClient.invalidateQueries({ queryKey: ["audit"] });
    },
  });
}

export const useSetOtpEnabled = () =>
  useOtpMutation(
    ({ kind, id, enabled, number }: { kind: OtpKind; id: string; enabled: boolean; number?: { mobile: string; name?: string } }) =>
      otpApi.setEnabled(kind, id, enabled, number),
  );

export const useAddOtpMobile = () =>
  useOtpMutation(({ kind, id, ...body }: { kind: OtpKind; id: string; mobile: string; name?: string }) =>
    otpApi.addMobile(kind, id, body),
  );

export const useRemoveOtpMobile = () =>
  useOtpMutation(({ kind, id, contactId }: { kind: OtpKind; id: string; contactId: string }) =>
    otpApi.removeMobile(kind, id, contactId),
  );

export const useIssueCodes = () =>
  useOtpMutation(({ kind, id, ...body }: { kind: OtpKind; id: string; validMinutes?: number; count: number }) =>
    otpApi.issue(kind, id, body),
  );

export const useMakeMasterKey = () => useOtpMutation(() => otpApi.makeMasterKey());

export const useSetMasterKeyScope = () =>
  useOtpMutation((onlyWhenTextFails: boolean) => otpApi.setMasterKeyScope(onlyWhenTextFails));

export const useRemoveMasterKey = () => useOtpMutation(() => otpApi.removeMasterKey());

export const useRevokeCode = () => useOtpMutation((codeId: string) => otpApi.revoke(codeId));

/** The owner's test message (WhatsApp or text) to see what Fast2SMS answers. Sends nothing that signs anyone in. */
export const useTestSend = () =>
  useMutation({ mutationFn: (v: { mobile: string; via: "whatsapp" | "sms" }) => otpApi.testSend(v.mobile, v.via) });

export const useSaveSmsSettings = () =>
  useOtpMutation((body: { apiKey?: string; otpId?: string }) => otpApi.saveSmsSettings(body));

export const useRemoveSmsSettings = () => useOtpMutation(() => otpApi.removeSmsSettings());

export const useSaveSmsLimits = () => useOtpMutation((limits: Partial<SmsLimits>) => otpApi.saveSmsLimits(limits));

export const useResetSmsLimits = () => useOtpMutation(() => otpApi.resetSmsLimits());

export const useClearSmsCounters = () => useOtpMutation(() => otpApi.clearSmsCounters());
