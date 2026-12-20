import { useState } from "react";

import type { OrderDetailResponse } from "../../../lib/types";
import { extractErrorMessage } from "../../../shared/api/client";
import { Dialog } from "../../../shared/ui/Dialog";
import { Button, ErrorText, Input, Select, Textarea } from "../../../shared/ui/ui";
import { useSetAdjustment } from "../queries";

/**
 * Adds rupees to the amount to pay, or takes them off, by hand, with a reason. It is meant for an unpaid order: the
 * total moves by exactly this much and the GST stays as it was worked out (a discount that should lower the GST is
 * "Give discount"). Mount it only while it is open, so it starts from the adjustment the order already has.
 */
export default function AdjustBillDialog({ detail, onClose }: { detail: OrderDetailResponse; onClose: () => void }) {
  const { order, totals } = detail;
  const set = useSetAdjustment();
  const existing = order.adjustment?.amount ?? 0;
  const [sign, setSign] = useState<"add" | "subtract">(existing < 0 ? "subtract" : "add");
  const [amount, setAmount] = useState(existing !== 0 ? String(Math.abs(existing)) : "");
  const [reason, setReason] = useState(order.adjustment?.reason ?? "");
  const [error, setError] = useState<string | null>(null);

  // What the bill comes to without any adjustment: the total less the one it already has.
  const base = totals.grandTotal - (totals.adjustment ?? 0);
  const typed = Number(amount);
  const wholeRupees = amount.trim() !== "" && Number.isInteger(typed) && typed > 0;
  const signed = sign === "add" ? typed : -typed;
  const tooMuch = wholeRupees && sign === "subtract" && typed > base;
  const ready = wholeRupees && !tooMuch && reason.trim().length >= 3;

  async function submit() {
    setError(null);
    try {
      await set.mutateAsync({ orderId: order._id, input: { amount: signed, reason: reason.trim() } });
      onClose();
    } catch (err) {
      setError(extractErrorMessage(err));
    }
  }

  return (
    <Dialog
      open
      title="Add or subtract an amount"
      description={`Correct the amount to pay by hand before the bill is settled. The GST is not changed; for a discount that lowers the GST use Give discount.${order.status === "billed" ? " The invoice keeps its number and its total changes." : ""}`}
      onClose={onClose}
      dismissible={!set.isPending}
      onSubmit={(e) => {
        e.preventDefault();
        if (ready) void submit();
      }}
      footer={
        <>
          <Button type="button" variant="secondary" onClick={onClose} disabled={set.isPending}>
            Close
          </Button>
          <Button type="submit" loading={set.isPending} disabled={!ready}>
            {set.isPending ? "Saving..." : existing !== 0 ? "Change adjustment" : "Apply adjustment"}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <div className="flex gap-2">
          <Select
            id="adjust-sign"
            aria-label="Add or subtract"
            className="!w-36"
            value={sign}
            onChange={(e) => setSign(e.target.value as "add" | "subtract")}
          >
            <option value="add">Add (+)</option>
            <option value="subtract">Subtract (−)</option>
          </Select>
          <Input
            id="adjust-amount"
            aria-label="Amount in rupees"
            type="number"
            inputMode="numeric"
            min={1}
            step={1}
            placeholder="Amount in ₹, e.g. 50"
            autoFocus
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
        </div>
        <label className="text-sm font-medium text-slate-700">
          Reason
          <Textarea
            id="adjust-reason"
            className="mt-1"
            rows={2}
            maxLength={200}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Round figure, price corrected, extra packing..."
          />
        </label>
        <p className="rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-700" data-testid="adjust-preview">
          Amount to pay: <span className="tabular-nums">₹{base.toFixed(0)}</span>
          {wholeRupees && !tooMuch && (
            <>
              {" "}
              → <span className="font-semibold tabular-nums">₹{(base + signed).toFixed(0)}</span>
            </>
          )}
        </p>
        {amount.trim() !== "" && !wholeRupees && <ErrorText>Enter a whole number of rupees.</ErrorText>}
        {tooMuch && <ErrorText>{`You can't take off more than the bill (₹${base.toFixed(0)}).`}</ErrorText>}
        <p className="text-xs text-slate-500">
          Staff can take off only up to their discount limit (together with any discount already given); the owner has no limit.
        </p>
        <ErrorText>{error}</ErrorText>
      </div>
    </Dialog>
  );
}
