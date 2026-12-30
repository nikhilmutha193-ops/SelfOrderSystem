import { useState } from "react";

import type { OrderDetailResponse } from "../../../lib/types";
import { extractErrorMessage } from "../../../shared/api/client";
import { Dialog } from "../../../shared/ui/Dialog";
import { Button, ErrorText, Field, Input, Select, Textarea } from "../../../shared/ui/ui";
import { ADJUSTMENT_NAMES, NO_CHANGE, adjustmentForTotal, totalWithAdjustment } from "../adjustment";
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

  const { base } = totalWithAdjustment(totals, 0);
  const now = totals.grandTotal;
  const without = totalWithAdjustment(totals, 0).total;
  const name = label.trim();

  // "No change": the cashier types what the guest pays (₹500 for a ₹506 bill) and the amount before GST is worked out.
  const noChange = name.toLowerCase() === NO_CHANGE.toLowerCase();
  const [byTotal, setByTotal] = useState(true);
  const payMode = noChange && byTotal;
  const [pays, setPays] = useState(() =>
    order.adjustment?.label?.trim().toLowerCase() === NO_CHANGE.toLowerCase() ? String(now) : String(Math.floor(without / 10) * 10)
  );
  const paysNumber = Number(pays);
  const paysValid = pays.trim() !== "" && Number.isInteger(paysNumber) && paysNumber >= 0;
  const reach = payMode && paysValid ? adjustmentForTotal(totals, paysNumber) : null;

  const typed = payMode ? Math.abs(reach?.amount ?? 0) : Number(amount);
  const signedTyped = sign === "add" ? typed : -typed;
  const signed = payMode ? (reach?.amount ?? 0) : signedTyped;
  const wholeRupees = payMode ? !!reach && reach.amount !== 0 : amount.trim() !== "" && Number.isInteger(typed) && typed > 0;
  const tooMuch = !payMode && wholeRupees && sign === "subtract" && typed > base;
  const after = wholeRupees && !tooMuch ? totalWithAdjustment(totals, signed).total : null;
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
              onClick={() => {
                setLabel(n);
                if (n === NO_CHANGE) {
                  setSign("subtract");
                  setByTotal(true);
                }
              }}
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

        {payMode ? (
          <div className="flex flex-col gap-2 rounded-lg border border-orange-200 bg-orange-50/60 p-3" data-testid="no-change">
            <Field
              label="Amount the guest pays (₹)"
              htmlFor="adjust-pays"
              hint={`The bill comes to ${rupee(without)} now. The amount to take off before GST is worked out so the total lands on this.`}
            >
              <Input
                id="adjust-pays"
                type="number"
                inputMode="numeric"
                min={0}
                step={1}
                value={pays}
                onChange={(e) => setPays(e.target.value)}
              />
            </Field>
            {pays.trim() !== "" && !paysValid && <ErrorText>Enter a whole number of rupees.</ErrorText>}
            {reach && reach.exact && reach.amount === 0 && (
              <p className="text-xs text-slate-600">The bill already comes to {rupee(reach.total)}: nothing to change.</p>
            )}
            {reach && reach.amount !== 0 && (
              <p className="text-xs text-slate-700">
                {reach.amount < 0 ? "Takes" : "Adds"} <strong>{rupee(Math.abs(reach.amount))}</strong>{" "}
                {reach.amount < 0 ? "off" : "on"} before GST, so the bill comes to {rupee(reach.total)}.
              </p>
            )}
            {reach && !reach.exact && (
              <div className="flex flex-col gap-2" data-testid="no-change-nearest">
                <p className="text-xs text-amber-800">
                  With GST and the rounding to the rupee, the bill can&apos;t come to exactly {rupee(paysNumber)}.
                  {reach.below != null || reach.above != null ? " Pick the nearest:" : ""}
                </p>
                <div className="flex flex-wrap gap-2">
                  {[reach.below, reach.above]
                    .filter((t): t is number => t != null && t !== without)
                    .map((t) => (
                      <Button key={t} type="button" size="sm" variant="secondary" onClick={() => setPays(String(t))}>
                        Use {rupee(t)}
                      </Button>
                    ))}
                </div>
              </div>
            )}
            <button
              type="button"
              className="self-start text-xs font-medium text-orange-700 hover:underline"
              onClick={() => {
                setByTotal(false);
                if (reach && reach.amount !== 0) {
                  setSign(reach.amount < 0 ? "subtract" : "add");
                  setAmount(String(Math.abs(reach.amount)));
                }
              }}
            >
              Type the amount before GST instead
            </button>
          </div>
        ) : (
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
        )}
        {noChange && !byTotal && (
          <button
            type="button"
            className="-mt-1 self-start text-xs font-medium text-orange-700 hover:underline"
            onClick={() => setByTotal(true)}
          >
            Type the amount the guest pays instead
          </button>
        )}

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
              {name || "The adjustment"} {signed > 0 ? "+" : "−"}
              {rupee(Math.abs(signed))} plus GST on it, rounded to the rupee.
            </p>
          )}
        </div>
        {!payMode && amount.trim() !== "" && !wholeRupees && <ErrorText>Enter a whole number of rupees.</ErrorText>}
        {tooMuch && <ErrorText>{`You can't take off more than the bill before GST (${rupee(base)}).`}</ErrorText>}
        <p className="text-xs text-slate-500">
          Staff can take off only up to their discount limit (together with any discount already given); the owner has no limit.
        </p>
        <ErrorText>{error}</ErrorText>
      </div>
    </Dialog>
  );
}
