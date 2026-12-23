import { useState } from "react";

import { ITEM_CANCEL_REASON_LABELS, type InvoiceChange, type ItemCancelReason, type OrderItem } from "../../../lib/types";
import ReasonDialog from "../../../shared/ui/ReasonDialog";
import type { CancelDishDone } from "../cancelDish";
import { useCancelOrderItem } from "../queries";
import { CancelQuantity } from "./CancelQuantity";

const OPTIONS = (Object.keys(ITEM_CANCEL_REASON_LABELS) as ItemCancelReason[]).map((value) => ({
  value,
  label: ITEM_CANCEL_REASON_LABELS[value],
}));

/**
 * Cancels a dish (or some of its plates) the kitchen already has, asking for a reason. On a bill that is made but not
 * paid the server cancels the dish and makes the invoice again in the same step, so nothing has to be reopened. `parts`
 * are the order lines behind one row (the POS shows plates of one dish as one row); plates that are not cooked yet go
 * first, then cooking, ready and served ones. Mount it only while a dish is picked.
 */
export function CancelDishDialog({
  item,
  parts = [item],
  billed,
  invoiceNumber,
  onClose,
  onDone,
}: {
  item: OrderItem;
  parts?: OrderItem[];
  billed: boolean;
  invoiceNumber?: string;
  onClose: () => void;
  onDone: (result: CancelDishDone) => void;
}) {
  const cancelItem = useCancelOrderItem();
  const [quantity, setQuantity] = useState(item.quantity);
  return (
    <ReasonDialog
      open
      title={`Cancel ${item.foodName}?`}
      extra={<CancelQuantity total={item.quantity} value={quantity} onChange={setQuantity} />}
      description={
        billed
          ? `The invoice${invoiceNumber ? ` ${invoiceNumber}` : ""} is updated at once: the dish comes off it and the amount to pay changes, but it keeps its number. What was cooked is written off.`
          : "The kitchen already has this dish. It comes off the bill, and what was cooked is written off."
      }
      confirmLabel="Cancel dish"
      danger
      options={OPTIONS}
      onCancel={onClose}
      onConfirm={async ({ option, note }) => {
        // Plates that are not cooked yet go first, then cooking, ready and served ones.
        const rank: Record<string, number> = { pending: 0, preparing: 1, ready: 2, served: 3 };
        let left = quantity;
        let first: InvoiceChange | null = null;
        let last: InvoiceChange | null = null;
        for (const part of [...parts].sort((a, b) => (rank[a.status] ?? 9) - (rank[b.status] ?? 9))) {
          if (left <= 0) break;
          const take = Math.min(left, part.quantity);
          const done = await cancelItem.mutateAsync({
            itemId: part._id,
            reason: option,
            note: note || undefined,
            quantity: take < part.quantity ? take : undefined,
          });
          if (done.invoice) {
            first = first ?? done.invoice;
            last = done.invoice;
          }
          left -= take;
        }
        onDone({
          name: item.foodName,
          invoice: first && last ? { ...last, was: first.was, couponRemoved: last.couponRemoved ?? first.couponRemoved } : null,
        });
      }}
    />
  );
}
