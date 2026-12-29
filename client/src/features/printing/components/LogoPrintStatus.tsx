import { useQuery } from "@tanstack/react-query";

import { api } from "../../../shared/api/client";
import { Alert } from "../../../shared/ui/ui";

interface LogoStatus {
  hasLogo: boolean;
  ok: boolean;
  problem: string | null;
}

/**
 * Says when the saved logo can't be printed on invoices and kitchen tickets (missing file, a WebP or GIF picture, a
 * link the server can't reach), so a printout without its logo is explained here instead of silently.
 */
export function LogoPrintStatus({ savedLogoUrl }: { savedLogoUrl: string }) {
  const status = useQuery({
    queryKey: ["restaurant", "logo-status", savedLogoUrl],
    queryFn: () => api.get<LogoStatus>("/restaurant/logo-status").then((res) => res.data),
    enabled: !!savedLogoUrl,
    staleTime: 60_000,
  });
  if (!savedLogoUrl || !status.data || status.data.ok || !status.data.hasLogo) return null;
  return (
    <Alert tone="warning" className="mt-3" title="The logo can't be printed">
      Printouts come out without it: {status.data.problem ?? "it could not be loaded"}. Change it under General →
      Branding.
    </Alert>
  );
}
