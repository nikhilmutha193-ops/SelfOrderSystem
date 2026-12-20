import { MessageCircle, Star, UserSearch } from "lucide-react";
import { useState } from "react";

import type { Order } from "../../../lib/types";
import { extractErrorMessage } from "../../../shared/api/client";
import { Button, ErrorText, Input } from "../../../shared/ui/ui";
import { customersApi } from "../api";
import { useAttachCustomer, useOrderCustomer, useRedeemPoints, useRemoveRedemption } from "../queries";

function formatPhone(phone: string) {
  return phone.length === 12 && phone.startsWith("91") ? `+91 ${phone.slice(2, 7)} ${phone.slice(7)}` : `+${phone}`;
}

/**
 * Opens WhatsApp with the bill link. When the guest left no number on the order it asks for one first,
 * so staff at the till can still send the bill.
 */
export function WhatsAppBillButton({
  orderId,
  compact = false,
  hasPhone = true,
}: {
  orderId: string;
  compact?: boolean;
  hasPhone?: boolean;
}) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  const [digits, setDigits] = useState("");

  async function send(phone?: string) {
    setError(null);
    setBusy(true);
    const tab = window.open("", "_blank");
    try {
      const share = await customersApi.shareBill(orderId, phone);
      if (tab) tab.location.href = share.whatsappUrl;
      else window.location.href = share.whatsappUrl;
      setAsking(false);
      setDigits("");
    } catch (err) {
      tab?.close();
      setError(extractErrorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-1">
      {asking && !hasPhone && (
        <form
          className="flex items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (digits.length === 10) void send(`+91 ${digits}`);
            else setError("Enter a 10-digit mobile number");
          }}
        >
          <span className="text-sm text-slate-500">+91</span>
          <Input
            aria-label="WhatsApp number"
            type="tel"
            inputMode="tel"
            maxLength={10}
            placeholder="98765 43210"
            autoFocus
            value={digits}
            onChange={(e) => setDigits(e.target.value.replace(/\D/g, ""))}
          />
          <Button type="submit" loading={busy}>
            Send
          </Button>
        </form>
      )}
      {!(asking && !hasPhone) && (
        <Button
          type="button"
          variant="secondary"
          icon={MessageCircle}
          loading={busy}
          className={compact ? "w-full" : "w-full sm:w-auto"}
          onClick={() => {
            if (hasPhone) void send();
            else setAsking(true);
          }}
        >
          Send bill on WhatsApp
        </Button>
      )}
      <ErrorText>{error}</ErrorText>
    </div>
  );
}

export function CustomerPanel({
  order,
  compact = false,
}: {
  order: Pick<Order, "_id" | "status" | "invoiceNumber"> & Partial<Pick<Order, "customerPhone">>;
  compact?: boolean;
}) {
  const data = useOrderCustomer(order._id).data;
  const attach = useAttachCustomer();
  const redeem = useRedeemPoints();
  const remove = useRemoveRedemption();
  // A number already on the order (typed with the coupon, or by the guest who skipped their name) is shown, so the
  // name can be added and the guest becomes a customer.
  const [typedPhone, setPhone] = useState<string | null>(null);
  const phone = typedPhone ?? order.customerPhone ?? "";
  const [name, setName] = useState("");
  const [points, setPoints] = useState("");
  const [changing, setChanging] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const customer = data?.customer ?? null;
  const loyalty = data?.loyalty;
  const redeemed = data?.redeem ?? null;
  const due = data?.credit?.balance ?? 0;
  const isOpen = order.status === "open";
  const billed = !!order.invoiceNumber && (order.status === "billed" || order.status === "closed");

  async function run(action: () => Promise<unknown>, after?: () => void) {
    setError(null);
    try {
      await action();
      after?.();
    } catch (err) {
      setError(extractErrorMessage(err));
    }
  }

  const canAttach = order.status === "open" || order.status === "billed";

  return (
    <div className={`flex flex-col gap-2 ${compact ? "text-sm" : ""}`} data-testid="customer-panel">
      {customer && !changing ? (
        <div className="flex items-start justify-between gap-3 rounded-xl border border-slate-200 p-3">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-orange-100 text-sm font-bold text-orange-700">
            {(customer.name || "G").slice(0, 1).toUpperCase()}
          </span>
          <div className="min-w-0 flex-1">
            <p className="font-semibold text-slate-800">
              {customer.name || "Guest"}{" "}
              <span className="font-normal text-slate-500">{formatPhone(customer.phone)}</span>
            </p>
            <p className="text-xs text-slate-500">
              {customer.visitCount === 0
                ? "First visit"
                : `${customer.visitCount} visit${customer.visitCount === 1 ? "" : "s"}`}{" "}
              · spent ₹{customer.totalSpend.toFixed(0)}
              {loyalty?.enabled && (
                <>
                  {" "}
                  · <span className="font-semibold text-orange-700">{customer.points} points</span> (₹
                  {customer.pointsValue.toFixed(0)})
                </>
              )}
            </p>
            {due > 0 && (
              <p className="mt-1 text-xs font-semibold text-red-700" data-testid="customer-due">
                ₹{due.toFixed(2)} due on their account
              </p>
            )}
          </div>
          {canAttach && !redeemed && (
            <Button type="button" size="sm" variant="ghost" onClick={() => setChanging(true)}>
              Change
            </Button>
          )}
        </div>
      ) : canAttach ? (
        <form
          className={`grid gap-2 ${compact ? "grid-cols-2" : "grid-cols-2 sm:grid-cols-[1fr_1fr_auto]"}`}
          onSubmit={(e) => {
            e.preventDefault();
            void run(
              () =>
                attach.mutateAsync({
                  orderId: order._id,
                  phone,
                  name: name.trim() || undefined,
                }),
              () => {
                setPhone(null);
                setName("");
                setChanging(false);
              },
            );
          }}
        >
          <Input
            id="customer-phone"
            type="tel"
            inputMode="tel"
            aria-label="Guest phone"
            placeholder="Guest phone"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
          />
          <Input
            aria-label="Guest name"
            placeholder="Name (needed for a new guest)"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <Button
            type="submit"
            variant="secondary"
            icon={UserSearch}
            className={compact ? "col-span-2" : "col-span-2 sm:col-span-1"}
            loading={attach.isPending}
            disabled={!phone.trim()}
          >
            Find guest
          </Button>
        </form>
      ) : (
        <p className="text-xs text-slate-400">No guest phone on this order.</p>
      )}

      {loyalty?.enabled &&
        customer &&
        isOpen &&
        (redeemed ? (
          <div className="flex items-center justify-between rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
            <span>
              {redeemed.points} points used · −₹{redeemed.amount.toFixed(2)}
            </span>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="!text-red-600 hover:!bg-red-50"
              loading={remove.isPending}
              onClick={() => run(() => remove.mutateAsync(order._id))}
            >
              Remove
            </Button>
          </div>
        ) : (
          customer.points >= loyalty.minRedeem && (
            <form
              className="flex flex-wrap items-center gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                void run(
                  () =>
                    redeem.mutateAsync({
                      orderId: order._id,
                      points: Number(points),
                    }),
                  () => setPoints(""),
                );
              }}
            >
              <Input
                id="redeem-points"
                className="!w-28"
                aria-label="Points to use"
                type="number"
                inputMode="numeric"
                min={loyalty.minRedeem}
                max={customer.points}
                placeholder={`${loyalty.minRedeem}–${customer.points}`}
                value={points}
                onChange={(e) => setPoints(e.target.value)}
              />
              <Button type="submit" variant="secondary" icon={Star} loading={redeem.isPending} disabled={!points}>
                Use points
              </Button>
              <Button type="button" size="sm" variant="ghost" onClick={() => setPoints(String(customer.points))}>
                Use all
              </Button>
            </form>
          )
        ))}

      {billed && !compact && <WhatsAppBillButton orderId={order._id} />}
      <ErrorText>{error}</ErrorText>
    </div>
  );
}
