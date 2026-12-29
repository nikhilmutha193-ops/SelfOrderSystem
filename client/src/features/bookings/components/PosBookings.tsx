import { CalendarClock, CalendarPlus, Phone, Users } from "lucide-react";
import { useState } from "react";

import { useCanEdit } from "../../../lib/adminAuth";
import { formatIstTime } from "../../../lib/istDate";
import type { PosBooking, PosSeatResult, PosTable } from "../../../lib/types";
import { extractErrorMessage } from "../../../shared/api/client";
import { Dialog } from "../../../shared/ui/Dialog";
import { Alert, Badge, Button, EmptyState, Select, Tabs } from "../../../shared/ui/ui";
import { confirmDialog } from "../../../shared/ui/confirm";
import { formatDate, formatSlot } from "../format";
import { useNoShowBooking, usePosBookings, useSeatFromPos } from "../queries";
import { ConfirmBookingDialog, NewBookingDialog } from "./BookingDialogs";
import { CancelBookingDialog } from "./CancelBookingDialog";

const NO_BOOKINGS: PosBooking[] = [];

/** Tables a booking can be seated at now: free, not walk-in, and not held by someone else's booking. */
function freeTablesFor(b: PosBooking, tables: PosTable[]) {
  return tables.filter(
    (t) => !t.isGuest && t.status === "available" && (!t.reservation?.current || t.reservation.bookingId === b._id)
  );
}

/**
 * The POS header's **Bookings** button (Bookings → Settings → Show bookings in the POS): a count of today's bookings
 * still to seat, and a list of today's and the coming days' bookings. Seating needs only Orders access; confirming,
 * cancelling, no-show and new bookings need Bookings edit.
 */
export function PosBookingsButton({ tables, onSeated }: { tables: PosTable[]; onSeated: (result: PosSeatResult) => void }) {
  const query = usePosBookings();
  const [open, setOpen] = useState(false);
  const data = query.data;
  if (!data || !data.enabled || !data.showInPos) return null;
  const late = data.bookings.some((b) => b.late && b.bookingDate === data.today);
  return (
    <>
      <button
        type="button"
        aria-label={`Bookings${data.todayCount ? `, ${data.todayCount} today` : ""}`}
        title="Table bookings"
        data-testid="pos-bookings"
        onClick={() => setOpen(true)}
        className="relative inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-slate-800 px-3 text-sm font-medium text-slate-200 hover:bg-slate-700 hover:text-white"
      >
        <CalendarClock size={16} aria-hidden="true" />
        <span className="hidden sm:inline">Bookings</span>
        {data.todayCount > 0 && (
          <span
            className={`inline-flex h-5 min-w-5 items-center justify-center rounded-full px-1 text-xs font-bold ${
              late ? "bg-red-500 text-white" : "bg-violet-400 text-slate-900"
            }`}
          >
            {data.todayCount}
          </span>
        )}
      </button>
      {open && (
        <PosBookingsDialog
          today={data.today}
          bookings={data.bookings ?? NO_BOOKINGS}
          tables={tables}
          onClose={() => setOpen(false)}
          onSeated={(result) => {
            setOpen(false);
            onSeated(result);
          }}
        />
      )}
    </>
  );
}

function PosBookingsDialog({
  today,
  bookings,
  tables,
  onClose,
  onSeated,
}: {
  today: string;
  bookings: PosBooking[];
  tables: PosTable[];
  onClose: () => void;
  onSeated: (result: PosSeatResult) => void;
}) {
  const canEdit = useCanEdit("bookings");
  const [tab, setTab] = useState<"today" | "upcoming">("today");
  const [creating, setCreating] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const todays = bookings.filter((b) => b.bookingDate === today);
  const upcoming = bookings.filter((b) => b.bookingDate !== today);
  const shown = tab === "today" ? todays : upcoming;
  const byDate = new Map<string, PosBooking[]>();
  for (const b of shown) byDate.set(b.bookingDate, [...(byDate.get(b.bookingDate) ?? []), b]);

  return (
    <Dialog
      open
      onClose={onClose}
      title="Table bookings"
      description="Seat a booked party: the table opens with the guest's name, mobile and number of guests."
      size="lg"
      footer={
        <>
          {canEdit && (
            <Button type="button" variant="secondary" icon={CalendarPlus} onClick={() => setCreating(true)}>
              New booking
            </Button>
          )}
          <Button type="button" onClick={onClose}>
            Close
          </Button>
        </>
      }
    >
      <Tabs
        value={tab}
        onChange={(v) => setTab(v as "today" | "upcoming")}
        items={[
          { value: "today", label: `Today (${todays.length})` },
          { value: "upcoming", label: `Next 6 days (${upcoming.length})` },
        ]}
      />
      {notice && (
        <Alert tone="success" className="mt-3">
          {notice}
        </Alert>
      )}
      <div className="mt-3 space-y-4">
        {shown.length === 0 && (
          <EmptyState title={tab === "today" ? "No bookings today" : "No bookings in the next 6 days"} />
        )}
        {[...byDate.entries()].map(([date, rows]) => (
          <section key={date}>
            {tab === "upcoming" && <h3 className="mb-2 text-sm font-semibold text-slate-700">{formatDate(date)}</h3>}
            <ul className="space-y-2">
              {rows.map((b) => (
                <BookingItem
                  key={b._id}
                  booking={b}
                  isToday={date === today}
                  tables={tables}
                  canEdit={canEdit}
                  onSeated={onSeated}
                  onNotice={setNotice}
                />
              ))}
            </ul>
          </section>
        ))}
      </div>
      {creating && (
        <NewBookingDialog
          date={today}
          pickDate
          onClose={() => setCreating(false)}
          onDone={(name) => setNotice(`Booking made for ${name}. Confirm it with a table when you are ready.`)}
        />
      )}
    </Dialog>
  );
}

const STATUS: Record<PosBooking["status"], { label: string; tone: "amber" | "blue" | "green" }> = {
  pending: { label: "Pending", tone: "amber" },
  confirmed: { label: "Confirmed", tone: "blue" },
  seated: { label: "Seated", tone: "green" },
};

function BookingItem({
  booking: b,
  isToday,
  tables,
  canEdit,
  onSeated,
  onNotice,
}: {
  booking: PosBooking;
  isToday: boolean;
  tables: PosTable[];
  canEdit: boolean;
  onSeated: (result: PosSeatResult) => void;
  onNotice: (text: string) => void;
}) {
  const seat = useSeatFromPos();
  const noShow = useNoShowBooking();
  const [seating, setSeating] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const free = freeTablesFor(b, tables);
  const bookedFree = !!b.tableId && free.some((t) => t._id === b.tableId);
  const [tableId, setTableId] = useState(bookedFree ? b.tableId! : "");
  const open = b.status !== "seated";

  async function doSeat() {
    setError(null);
    if (!tableId) {
      setError("Choose a table to seat the guests at");
      return;
    }
    try {
      onSeated(await seat.mutateAsync({ id: b._id, tableId }));
    } catch (err) {
      setError(extractErrorMessage(err));
    }
  }

  return (
    <li
      data-testid="pos-booking"
      className={`rounded-xl border p-3 ${b.late && open ? "border-red-300 bg-red-50" : "border-slate-200 bg-white"} ${
        open ? "" : "opacity-70"
      }`}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="font-semibold text-slate-900">
            {formatSlot(b.slotStart, b.slotEnd)} · {b.customerName}
          </p>
          <p className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-slate-600">
            <span className="inline-flex items-center gap-1">
              <Users size={14} aria-hidden="true" /> {b.partySize} guest{b.partySize === 1 ? "" : "s"}
            </span>
            <a href={`tel:+${b.phone}`} className="inline-flex items-center gap-1 hover:underline">
              <Phone size={14} aria-hidden="true" /> {b.phoneDisplay}
            </a>
            <span>{b.tableCode ? `Table ${b.tableCode}` : "No table yet"}</span>
          </p>
          {b.notes && <p className="mt-1 text-sm text-slate-700">Note: {b.notes}</p>}
        </div>
        <div className="flex items-center gap-1.5">
          {b.late && open && <Badge tone="red">Late</Badge>}
          <Badge tone={STATUS[b.status].tone}>
            {STATUS[b.status].label}
            {b.status === "seated" && b.seatedAt ? ` ${formatIstTime(b.seatedAt)}` : ""}
          </Badge>
        </div>
      </div>

      {open && (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          {isToday && !seating && (
            <Button type="button" size="sm" onClick={() => setSeating(true)}>
              Seat
            </Button>
          )}
          {canEdit && b.status === "pending" && (
            <Button type="button" size="sm" variant="secondary" onClick={() => setConfirming(true)}>
              Confirm
            </Button>
          )}
          {canEdit && isToday && (
            <Button
              type="button"
              size="sm"
              variant="secondary"
              loading={noShow.isPending}
              onClick={async () => {
                const ok = await confirmDialog({
                  title: `Mark ${b.customerName} as a no-show?`,
                  message: "The booking is closed and its table is free again. The guest is texted if that text is on.",
                  confirmLabel: "Mark no-show",
                });
                if (!ok) return;
                try {
                  await noShow.mutateAsync(b._id);
                  onNotice(`${b.customerName}'s booking was marked as a no-show.`);
                } catch (err) {
                  setError(extractErrorMessage(err));
                }
              }}
            >
              No-show
            </Button>
          )}
          {canEdit && (
            <Button type="button" size="sm" variant="ghost" className="text-red-700" onClick={() => setCancelling(true)}>
              Cancel booking
            </Button>
          )}
        </div>
      )}

      {seating && (
        <div className="mt-2 flex flex-wrap items-end gap-2 rounded-lg bg-slate-50 p-2">
          <label className="min-w-0 flex-1 text-sm font-medium text-slate-700" htmlFor={`seat-${b._id}`}>
            Seat at
            <Select id={`seat-${b._id}`} value={tableId} onChange={(e) => setTableId(e.target.value)} className="mt-1">
              <option value="" disabled>
                {free.length === 0 ? "No table is free right now" : "Choose a free table"}
              </option>
              {free.map((t) => (
                <option key={t._id} value={t._id}>
                  {t.code}
                  {t._id === b.tableId ? " (booked)" : ""}
                </option>
              ))}
            </Select>
          </label>
          <Button type="button" size="sm" loading={seat.isPending} disabled={!tableId} onClick={doSeat}>
            Seat and open table
          </Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => setSeating(false)}>
            Back
          </Button>
          {b.tableId && !bookedFree && (
            <p className="w-full text-xs text-amber-800">
              Table {b.tableCode} is in use right now. Pick another free table.
            </p>
          )}
        </div>
      )}
      {error && <p className="mt-2 text-sm font-medium text-red-700">{error}</p>}

      {confirming && (
        <ConfirmBookingDialog
          booking={b}
          onClose={() => setConfirming(false)}
          onDone={() => onNotice(`${b.customerName}'s booking is confirmed.`)}
        />
      )}
      {cancelling && (
        <CancelBookingDialog
          booking={{ id: b._id, name: b.customerName, when: `${formatDate(b.bookingDate)} at ${formatIstTime(b.slotStart)}` }}
          onClose={() => setCancelling(false)}
          onDone={() => onNotice(`${b.customerName}'s booking was cancelled.`)}
        />
      )}
    </li>
  );
}
