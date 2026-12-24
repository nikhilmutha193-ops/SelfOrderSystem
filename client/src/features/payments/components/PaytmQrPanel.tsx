import { useQueryClient } from "@tanstack/react-query";
import { QrCode, RefreshCw } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import type { PaytmBillQr } from "../../../lib/types";
import { extractErrorMessage } from "../../../shared/api/client";
import { Button, ErrorText } from "../../../shared/ui/ui";
import { orderKeys, useOrder } from "../../orders/queries";
import { paymentsApi } from "../api";

const CHECK_EVERY_MS = 4000;

const rupees = (paise: number) => (paise / 100).toFixed(2);

/**
 * A Paytm UPI QR made for this bill, for the guest to scan with any UPI app. The till asks Paytm every few seconds
 * whether it was paid, and the bill is settled by itself (UPI, received by Paytm, with the Paytm transaction id), so
 * nobody has to check the phone or the soundbox. Shown only when Paytm is the online payment gateway.
 */
export function PaytmQrPanel({
  orderId,
  total,
  disabled,
  onPaid,
}: {
  orderId: string;
  total: number;
  disabled: boolean;
  onPaid: () => void;
}) {
  const available = useOrder(orderId).data?.paytmQr;
  const queryClient = useQueryClient();
  const [qr, setQr] = useState<PaytmBillQr | null>(null);
  const [state, setState] = useState<"waiting" | "expired" | "attention">("waiting");
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const checking = useRef(false);
  // The bill changed since the QR was made (a charge removed, a discount...): that QR is for the old amount.
  const stale = !!qr && Math.round(total * 100) !== qr.amount;

  useEffect(() => {
    if (!qr || state !== "waiting" || stale) return;
    const tick = setInterval(() => setNow(Date.now()), 1000);
    const poll = setInterval(() => void check(), CHECK_EVERY_MS);
    return () => {
      clearInterval(tick);
      clearInterval(poll);
    };
    // check reads the latest qr through its argument-free closure; restarting on qr/state is what matters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [qr, state, stale]);

  if (!available) return null;

  async function show() {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      setQr(await paymentsApi.paytmQr(orderId));
      setState("waiting");
      setNow(Date.now());
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function check() {
    if (!qr || checking.current) return;
    checking.current = true;
    try {
      const result = await paymentsApi.checkPaytmQr(qr.gatewayOrderId);
      setMessage(result.message);
      if (result.status === "paid") {
        await queryClient.invalidateQueries({ queryKey: orderKeys.all });
        onPaid();
      } else if (result.status === "expired") setState("expired");
      else if (result.status === "mismatch" || result.status === "duplicate") {
        setState("attention");
        setMessage(
          result.status === "duplicate"
            ? "Paid, but this order was already paid. Refund it from the Paytm dashboard."
            : "Paid, but the bill changed after the QR was made. Settle the bill by hand (see Online payments)."
        );
      }
    } catch (err) {
      setError(extractErrorMessage(err));
    } finally {
      checking.current = false;
    }
  }

  const secondsLeft = qr ? Math.max(0, Math.round((new Date(qr.expiresAt).getTime() - now) / 1000)) : 0;

  return (
    <div className="flex flex-col gap-3 rounded-xl border border-sky-200 bg-sky-50/60 p-3" data-testid="paytm-qr">
      {!qr || stale ? (
        <>
          <Button type="button" variant="secondary" icon={QrCode} loading={busy} disabled={disabled} onClick={show}>
            Show Paytm QR · ₹{total.toFixed(2)}
          </Button>
          <p className="text-xs text-slate-600">
            {stale
              ? "The bill changed, so the last QR is for the old amount. Show a new one."
              : "A QR for exactly this bill. The guest scans it with any UPI app and the bill is marked paid by itself."}
          </p>
        </>
      ) : (
        <div className="flex flex-col items-center gap-2 text-center">
          <p className="text-sm font-semibold text-slate-900">Scan to pay ₹{rupees(qr.amount)} with any UPI app</p>
          <img
            src={qr.image}
            alt={`Paytm QR for ₹${rupees(qr.amount)}`}
            className={`h-56 w-56 rounded-lg bg-white p-2 ${state === "waiting" ? "" : "opacity-30"}`}
          />
          {state === "waiting" && (
            <p className="text-sm text-slate-700" role="status">
              Waiting for the payment… it is checked every few seconds. Expires in {Math.floor(secondsLeft / 60)}:
              {String(secondsLeft % 60).padStart(2, "0")}.
            </p>
          )}
          {state === "expired" && <p className="text-sm font-medium text-amber-800">This QR has expired. Show a new one.</p>}
          {message && (
            <p className={`text-sm ${state === "attention" ? "font-medium text-red-700" : "text-amber-800"}`}>{message}</p>
          )}
          <div className="flex flex-wrap justify-center gap-2">
            {state === "waiting" && (
              <Button type="button" size="sm" variant="secondary" icon={RefreshCw} onClick={() => void check()}>
                Check now
              </Button>
            )}
            {state === "expired" && (
              <Button type="button" size="sm" icon={QrCode} loading={busy} onClick={show}>
                New QR
              </Button>
            )}
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => {
                setQr(null);
                setMessage(null);
              }}
            >
              Hide QR
            </Button>
          </div>
        </div>
      )}
      <ErrorText>{error}</ErrorText>
    </div>
  );
}
