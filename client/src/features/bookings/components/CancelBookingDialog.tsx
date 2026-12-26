import ReasonDialog from "../../../shared/ui/ReasonDialog";
import { useCancelBooking } from "../queries";

type CancelReason = "guest" | "kitchen" | "wrong" | "other";

const REASONS: { value: CancelReason; label: string }[] = [
  { value: "guest", label: "Guest called to cancel" },
  { value: "kitchen", label: "No tables / kitchen issue" },
  { value: "wrong", label: "Wrong booking" },
  { value: "other", label: "Other" },
];

/**
 * Cancels a booking with a reason (required): picked from the list, with an optional note. The reason is kept on the
 * booking, written to the audit log and told to the guest in the cancellation text ("Reason: ..."). Used by the
 * Bookings page and the Reserved badge on the Tables page and the POS map. Mount it only while a booking is picked.
 */
export function CancelBookingDialog({
  booking,
  onClose,
  onDone,
}: {
  booking: { id: string; name: string; when: string };
  onClose: () => void;
  onDone?: () => void;
}) {
  const cancel = useCancelBooking();
  return (
    <ReasonDialog<CancelReason>
      open
      title={`Cancel ${booking.name}'s booking?`}
      description={`${booking.when}. The table is freed straight away, and the guest is texted the reason.`}
      confirmLabel="Cancel booking"
      danger
      options={REASONS}
      onCancel={onClose}
      onConfirm={async ({ option, note }) => {
        const label = REASONS.find((r) => r.value === option)?.label ?? "Other";
        const reason = note ? (option === "other" ? note : `${label}: ${note}`) : label;
        await cancel.mutateAsync({ id: booking.id, reason });
        onDone?.();
        onClose();
      }}
    />
  );
}
