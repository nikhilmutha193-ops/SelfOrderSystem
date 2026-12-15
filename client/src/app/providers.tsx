import { QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";

import { queryClient } from "../shared/api/queryClient";
import ConfirmHost from "../shared/ui/ConfirmHost";
import GuestDetailsHost from "../shared/ui/GuestDetailsHost";

export default function AppProviders({ children }: { children: ReactNode }) {
  return (
    <QueryClientProvider client={queryClient}>
      {children}
      <ConfirmHost />
      <GuestDetailsHost />
    </QueryClientProvider>
  );
}
