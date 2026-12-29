import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { staffApi } from "./api";

const key = ["staff"] as const;

export const useStaffList = () => useQuery({ queryKey: [...key, "list"], queryFn: staffApi.list });
export const useAttendance = (month: string) =>
  useQuery({ queryKey: [...key, "attendance", month], queryFn: () => staffApi.attendance(month) });
export const useAdjustments = (month: string) =>
  useQuery({ queryKey: [...key, "adjustments", month], queryFn: () => staffApi.adjustments(month) });
export const usePayroll = (month: string) =>
  useQuery({ queryKey: [...key, "payroll", month], queryFn: () => staffApi.payroll(month) });

/** Every staff change can alter attendance, pay and payslips, so they all refresh together. */
export function useStaffMutation<TVars, TData>(fn: (vars: TVars) => Promise<TData>) {
  const queryClient = useQueryClient();
  return useMutation({ mutationFn: fn, onSuccess: () => queryClient.invalidateQueries({ queryKey: key }) });
}
