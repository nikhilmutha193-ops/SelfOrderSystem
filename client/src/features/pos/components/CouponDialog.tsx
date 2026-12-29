import { Printer, UserRound } from "lucide-react";
import { useState } from "react";

import { guestAlias, isPlaceholderName } from "../../../lib/guestName";
import type { Order, OrderCoupon } from "../../../lib/types";
import { extractErrorMessage } from "../../../shared/api/client";
import { Dialog } from "../../../shared/ui/Dialog";
import { Badge, Button, ErrorText, Field, Input } from "../../../shared/ui/ui";
import { customersApi } from "../../customers/api";
import { useApplyCoupon, useOrderCoupons, useRemoveCoupon, useUpdateOrderCustomer } from "../../orders/queries";

const rupees = (n: number) => `₹${n.toFixed(2)}`;
const NO_COUPONS: OrderCoupon[] = [];

/** A coupon needs the guest's mobile number on the order (the same test the server makes). */
const hasMobile = (phone: string | undefined) => (phone ?? "").replace(/\D/g, "").length >= 8;

function offerText(c: OrderCoupon) {
  const off = c.type === "percent" ? `${c.value}% off` : `${rupees(c.value)} off`;
  const cap = c.type === "percent" && c.maxDiscountAmount ? `, up to ${rupees(c.maxDiscountAmount)}` : "";
  const min = c.minOrderValue > 0 ? ` · minimum ${rupees(c.minOrderValue)}` : "";
  return `${off}${cap}${min}`;
}

/**
 * Coupons the order can use: pick one to apply it, or take the applied one off. On a bill that was already made (not
 * paid yet) the invoice is made again with its own number and the dialog offers to print the updated invoice.
 */
export function CouponDialog({
  open,
  onClose,
  order,
  subtotal,
  onPrintInvoice,
}: {
  open: boolean;
  onClose: () => void;
  order: Order;
  subtotal: number;
  /** Prints (or opens) the invoice again; given for a bill that was made, so the new total can be handed over. */
  onPrintInvoice?: () => void;
}) {
  const billed = order.status === "billed";
  const [changed, setChanged] = useState(false);
  const offers = useOrderCoupons(open ? order._id : undefined, subtotal);
  const apply = useApplyCoupon();
  const remove = useRemoveCoupon();
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  // The guest's mobile number and name, asked while the order has no number (a coupon needs one).
  const updateCustomer = useUpdateOrderCustomer();
  const [phone, setPhone] = useState("");
  const [name, setName] = useState("");
  const needsMobile = !hasMobile(order.customerPhone);
  const coupons = offers.data ?? NO_COUPONS;
  const busy = apply.isPending || remove.isPending;

  async function run(action: () => Promise<unknown>, done?: () => void) {
    setError(null);
    try {
      await action();
      if (billed) setChanged(true);
      done?.();
    } catch (err) {
      setError(extractErrorMessage(err));
    }
  }

  const applyCode = (value: string) =>
    run(
      () => apply.mutateAsync({ orderId: order._id, code: value.trim().toUpperCase() }),
      () => {
        setCode("");
        // An open order is simply updated; a bill that was made stays open for printing the new invoice.
        if (!billed) onClose();
      },
    );

  function close() {
    setChanged(false);
    setPhone("");
    setName("");
    onClose();
  }

  /**
   * Puts the typed mobile number on the order. A name left empty is filled in: the order's own name when it has a real
   * one, else the name of the customer this number already belongs to, else a short guest name like "Guest K7M2" (the
   * customer is then not added to the customer list, which needs a real name).
   */
  async function saveDetails() {
    setError(null);
    const typed = name.trim();
    try {
      // The lookup also checks the number is a real one (the server answers 400 for one that is not).
      const known = (await customersApi.lookup(phone.trim())).customer;
      const customerName =
        typed ||
        (!isPlaceholderName(order.customerName) ? order.customerName : known?.name || guestAlias());
      await updateCustomer.mutateAsync({
        orderId: order._id,
        input: { customerPhone: phone.trim(), customerName },
      });
      setPhone("");
      setName("");
    } catch (err) {
      setError(extractErrorMessage(err));
    }
  }

  return (
    <Dialog
      open={open}
      onClose={close}
      size="md"
      title="Coupons"
      description={
        billed
          ? `The invoice ${order.invoiceNumber ?? ""} is made. A coupon changes its total; it keeps its number. A coupon needs the customer's mobile number on the order.`
          : `Bill so far ${rupees(subtotal)}. A coupon needs the customer's mobile number on the order.`
      }
      footer={
        <Button variant="secondary" onClick={close}>
          Close
        </Button>
      }
    >
      <div className="flex flex-col gap-3 text-sm">
        <ErrorText>{error}</ErrorText>

        {needsMobile && (
          <form
            className="flex flex-col gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (phone.trim()) void saveDetails();
            }}
          >
            <span className="flex items-center gap-2 font-semibold text-amber-900">
              <UserRound className="size-4" aria-hidden /> Add the guest's mobile number
            </span>
            <span className="text-xs text-amber-800">A coupon can only be used with a mobile number on the order.</span>
            <div className="grid gap-2 sm:grid-cols-2">
              <Field label="Mobile number" htmlFor="coupon-phone">
                <Input
                  id="coupon-phone"
                  type="tel"
                  inputMode="tel"
                  autoComplete="off"
                  placeholder="10-digit mobile"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                />
              </Field>
              <Field label="Name (optional)" htmlFor="coupon-name">
                <Input
                  id="coupon-name"
                  autoComplete="off"
                  placeholder={isPlaceholderName(order.customerName) ? "Empty: a guest name is added" : order.customerName}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </Field>
            </div>
            <Button
              type="submit"
              size="sm"
              className="self-start"
              loading={updateCustomer.isPending}
              disabled={!hasMobile(phone) || updateCustomer.isPending}
            >
              Save number
            </Button>
          </form>
        )}

        {billed && changed && (
          <div className="flex flex-col gap-2 rounded-lg border border-green-200 bg-green-50 px-3 py-2" role="status">
            <span className="font-medium text-green-800">
              Invoice updated: {order.couponCode ? `coupon ${order.couponCode} applied` : "coupon removed"}.
            </span>
            {onPrintInvoice && (
              <Button
                size="sm"
                icon={Printer}
                onClick={() => {
                  onPrintInvoice();
                  close();
                }}
              >
                Print updated invoice
              </Button>
            )}
          </div>
        )}

        {order.couponCode && (
          <div className="flex items-center justify-between gap-3 rounded-lg border border-green-200 bg-green-50 px-3 py-2">
            <span>
              <span className="font-semibold">{order.couponCode}</span> is applied
            </span>
            <Button
              size="sm"
              variant="ghost"
              className="!text-red-600 hover:!bg-red-50"
              loading={remove.isPending}
              onClick={() => run(() => remove.mutateAsync(order._id))}
            >
              Remove
            </Button>
          </div>
        )}

        {offers.isLoading && <p className="text-slate-500">Loading coupons...</p>}
        {!offers.isLoading && coupons.length === 0 && <p className="text-slate-500">No coupons are available right now.</p>}

        <ul className="flex flex-col gap-2">
          {coupons.map((c) => {
            const applied = order.couponCode === c.code;
            return (
              <li
                key={c.code}
                className={`flex items-center justify-between gap-3 rounded-lg border px-3 py-2 ${
                  applied ? "border-green-300 bg-green-50" : "border-slate-200"
                } ${!c.eligible ? "opacity-70" : ""}`}
              >
                <span className="min-w-0">
                  <span className="flex items-center gap-2">
                    <span className="font-semibold text-slate-900">{c.code}</span>
                    {applied && <Badge tone="green">Applied</Badge>}
                  </span>
                  <span className="block text-xs text-slate-500">{offerText(c)}</span>
                  <span className={`block text-xs ${c.eligible ? "font-medium text-green-700" : "text-amber-700"}`}>
                    {c.eligible ? `Saves ${rupees(c.discount)}` : c.reason}
                  </span>
                </span>
                <Button size="sm" disabled={!c.eligible || applied || busy} onClick={() => applyCode(c.code)}>
                  Apply
                </Button>
              </li>
            );
          })}
        </ul>

        <form
          className="flex gap-2 border-t border-slate-100 pt-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (code.trim()) void applyCode(code);
          }}
        >
          <Input
            aria-label="Coupon code"
            placeholder="Or type a coupon code"
            value={code}
            onChange={(e) => setCode(e.target.value.toUpperCase())}
          />
          <Button type="submit" variant="secondary" disabled={!code.trim() || busy}>
            Apply
          </Button>
        </form>
      </div>
    </Dialog>
  );
}

/** One line in the order panel's totals: the coupon on the order, or a button to pick one. */
export function CouponRow({
  order,
  subtotal,
  discount,
  onPrintInvoice,
}: {
  order: Order;
  subtotal: number;
  discount: number;
  onPrintInvoice?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const offers = useOrderCoupons(order._id, subtotal);
  const usable = (offers.data ?? NO_COUPONS).filter((c) => c.eligible).length;
  const available = (offers.data ?? NO_COUPONS).length;

  return (
    <>
      <div className="flex items-center justify-between gap-2 text-slate-600">
        <span>{order.couponCode ? `Coupon ${order.couponCode}` : "Coupon"}</span>
        <span className="flex items-center gap-2 tabular-nums">
          {order.couponCode && discount > 0 && <span className="text-green-700">−{rupees(discount)}</span>}
          <button
            type="button"
            onClick={() => setOpen(true)}
            className="rounded-md border border-slate-300 px-2 py-0.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            {order.couponCode ? "Change" : available > 0 ? `Coupons (${usable}/${available})` : "Coupons"}
          </button>
        </span>
      </div>
      <CouponDialog
        open={open}
        onClose={() => setOpen(false)}
        order={order}
        subtotal={subtotal}
        onPrintInvoice={onPrintInvoice}
      />
    </>
  );
}
