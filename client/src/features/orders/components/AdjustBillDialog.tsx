import { useState } from "react";

import type { OrderDetailResponse } from "../../../lib/types";
import { extractErrorMessage } from "../../../shared/api/client";
import { Dialog } from "../../../shared/ui/Dialog";
import { Button, ErrorText, Field, Input, Select, Textarea } from "../../../shared/ui/ui";
import { ADJUSTMENT_NAMES, totalWithAdjustment } from "../adjustment";
import { useSetAdjustment } from "../queries";

const rupee = (n: number) => `₹${n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/**
 * Adds rupees to the bill, or takes them off, by hand, under a name printed on the invoice ("Corkage", "Breakage").
 * It is part of the taxable value, before GST, so the amount to pay moves by the amount plus its GST. Meant for an
 * unpaid order. Mount it only while it is open, so it starts from the adjustment the order already has.
 */
export default function AdjustBillDialog({ detail, onClose }: { detail: OrderDetailResponse; onClose: () => void }) {
  const { order, totals } = detail;
  const set = useSetAdjustment();
  const existing = order.adjustment?.amount ?? 0;
  const [sign, setSign] = useState<"add" | "subtract">(existing < 0 ? "subtract" : "add");
  const [amount, setAmount] = useState(existing !== 0 ? String(Math.abs(existing)) : "");
  const [label, setLabel] = useState(order.adjustment?.label ?? "");
  const [reason, setReason] = useState(order.adjustment?.reason ?? "");
  const [error, setError] = useState<string | null>(null);

  const typed = Number(amount);
  const wholeRupees = amount.trim() !== "" && Number.isInteger(typed) && typed > 0;
  const signed = sign === "add" ? typed : -typed;
  const { base } = totalWithAdjustment(totals, 0);
  const now = totals.grandTotal;
  const without = totalWithAdjustment(totals, 0).total;
  const tooMuch = wholeRupees && sign === "subtract" && typed > base;
  const after = wholeRupees && !tooMuch ? totalWithAdjustment(totals, signed).total : null;
  const name = label.trim();
  const ready = wholeRupees && !tooMuch && name.length >= 2;
  const hasGst = totals.taxLines.some((t) => t.percent > 0);

  async function submit() {
    setError(null);
    try {
      await set.mutateAsync({ orderId: order._id, input: { amount: signed, label: name, reason: reason.trim() } });
      onClose();
    } catch (err) {
      setError(extractErrorMessage(err));
    }
  }

  return (
    <Dialog
      open
      title="Add or subtract an amount"
      description={`It is added before GST${hasGst ? ", so GST is worked out on it too" : ""}, and printed on the invoice under the name you give it.${order.status === "billed" ? " The invoice keeps its number and its totals change." : ""}`}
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
        <Field label="Name on the invoice" htmlFor="adjust-label" hint="For example Corkage, Breakage or Special discount.">
          <Input
            id="adjust-label"
            maxLength={40}
            autoFocus
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder="Corkage"
          />
        </Field>
        <div className="flex flex-wrap gap-2" aria-label="Quick names">
          {ADJUSTMENT_NAMES.map((n) => (
            <button
              key={n}
              type="button"
              aria-pressed={name === n}
              onClick={() => setLabel(n)}
              className={`rounded-full border px-3 py-1 text-xs font-medium ${
                name === n
                  ? "border-orange-600 bg-orange-600 text-white"
                  : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
              }`}
            >
              {n}
            </button>
          ))}
        </div>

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
            aria-label="Amount in rupees, before GST"
            type="number"
            inputMode="numeric"
            min={1}
            step={1}
            placeholder="Amount in ₹ before GST"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
        </div>

        <Field label="Note (optional)" htmlFor="adjust-reason" hint="Kept in the audit log only, not printed.">
          <Textarea
            id="adjust-reason"
            rows={2}
            maxLength={200}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Two bottles brought by the guest..."
          />
        </Field>

        <div className="rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-700" data-testid="adjust-preview">
          <p>
            Amount to pay: <span className="tabular-nums">{rupee(existing !== 0 ? now : without)}</span>
            {after != null && (
              <>
                {" "}
                → <span className="font-semibold tabular-nums">{rupee(after)}</span>
              </>
            )}
          </p>
          {after != null && hasGst && (
            <p className="mt-0.5 text-xs text-slate-500">
              {name || "The adjustment"} {sign === "add" ? "+" : "−"}
              {rupee(typed)} plus GST on it, rounded to the rupee.
            </p>
          )}
        </div>
        {amount.trim() !== "" && !wholeRupees && <ErrorText>Enter a whole number of rupees.</ErrorText>}
        {tooMuch && <ErrorText>{`You can't take off more than the bill before GST (${rupee(base)}).`}</ErrorText>}
        <p className="text-xs text-slate-500">
          Staff can take off only up to their discount limit (together with any discount already given); the owner has no limit.
        </p>
        <ErrorText>{error}</ErrorText>
      </div>
    </Dialog>
  );
}
