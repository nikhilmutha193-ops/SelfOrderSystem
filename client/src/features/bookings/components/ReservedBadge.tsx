import { CalendarClock } from "lucide-react";
import { useState } from "react";

import { useCanEdit } from "../../../lib/adminAuth";
import { formatIstTime } from "../../../lib/istDate";
import type { TableReservation } from "../../../lib/types";
import { CancelBookingDialog } from "./CancelBookingDialog";

/**
 * "Reserved · Ravi · 8:00 pm · 4 guests" on a table that has a confirmed booking now or within half an hour (Tables
 * page and POS map), with Cancel booking (a reason is required) for logins that can edit Bookings.
 */
export function ReservedBadge({
  reservation,
  tableCode,
  compact = false,
  onCancelled,
}: {
  reservation: TableReservation;
  tableCode: string;
  compact?: boolean;
  onCancelled?: () => void;
}) {
  const canCancel = useCanEdit("bookings");
  const [cancelling, setCancelling] = useState(false);
  const time = formatIstTime(reservation.slotStart);
  return (
    <span
      className={`inline-flex max-w-full flex-wrap items-center gap-x-1.5 gap-y-0.5 rounded-md bg-violet-50 px-2 py-1 text-xs text-violet-900 ring-1 ring-violet-200 ${compact ? "" : "sm:text-sm"}`}
      data-testid="reserved-badge"
    >
      <CalendarClock size={13} aria-hidden="true" className="shrink-0 text-violet-600" />
      <span className="font-semibold">{reservation.current ? "Reserved now" : "Reserved"}</span>
      <span className="min-w-0 truncate">
        {reservation.customerName} · {time} · {reservation.partySize} guest{reservation.partySize === 1 ? "" : "s"}
      </span>
      {canCancel && (
        <button
          type="button"
          className="font-semibold text-red-700 hover:underline"
          aria-label={`Cancel ${reservation.customerName}'s booking on ${tableCode}`}
          onClick={(e) => {
            e.stopPropagation();
            setCancelling(true);
          }}
        >
          Cancel booking
        </button>
      )}
      {cancelling && (
        <CancelBookingDialog
          booking={{ id: reservation.bookingId, name: reservation.customerName, when: `Table ${tableCode} at ${time}` }}
          onClose={() => setCancelling(false)}
          onDone={onCancelled}
        />
      )}
    </span>
  );
}
