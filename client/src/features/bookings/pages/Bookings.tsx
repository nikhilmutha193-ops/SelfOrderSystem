import { CalendarClock, Phone, Users } from "lucide-react";
import { useMemo, useState } from "react";

import { useCanEdit } from "../../../lib/adminAuth";
import { todayIst } from "../../../lib/istDate";
import type { Booking, BookingSettings } from "../../../lib/types";
import { extractErrorMessage } from "../../../shared/api/client";
import { usePageTour, type TourStep } from "../../../shared/ui/PageTour";
import {
  Badge,
  type BadgeTone,
  Button,
  Card,
  EmptyState,
  ErrorText,
  Field,
  Input,
  PageHeader,
  Switch,
  TableWrap,
} from "../../../shared/ui/ui";
import {
  useBookings,
  useBookingSettings,
  useNoShowBooking,
  useSaveBookingSettings,
  useSeatBooking,
} from "../queries";
import { CancelBookingDialog } from "../components/CancelBookingDialog";
import { ConfirmBookingDialog, NewBookingDialog } from "../components/BookingDialogs";
import { formatDate, formatSlot } from "../format";

const NO_BOOKINGS: Booking[] = [];

const STATUS_TONE: Record<Booking["status"], BadgeTone> = {
  pending: "amber",
  confirmed: "blue",
  seated: "green",
  cancelled: "gray",
  no_show: "red",
};

const STATUS_LABEL: Record<Booking["status"], string> = {
  pending: "Pending",
  confirmed: "Confirmed",
  seated: "Seated",
  cancelled: "Cancelled",
  no_show: "No-show",
};

function SettingsCard({ canEdit }: { canEdit: boolean }) {
  const settings = useBookingSettings();
  const save = useSaveBookingSettings();
  const [draft, setDraft] = useState<BookingSettings | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const form = draft ?? settings.data;
  if (!form) return null;

  const set = (patch: Partial<BookingSettings>) => {
    setSaved(false);
    setDraft({ ...form, ...patch });
  };

  return (
    <Card data-tour="booking-settings">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-semibold text-slate-900">Booking settings</h2>
        <div className="flex items-center gap-3">
          <label htmlFor="booking-enabled" className="text-sm font-medium text-slate-700">
            Take table bookings
          </label>
          <Switch id="booking-enabled" disabled={!canEdit} checked={form.enabled} onChange={(v) => set({ enabled: v })} />
        </div>
      </div>
      <div className="mt-3 grid gap-3 sm:grid-cols-3">
        <Field label="Opens at" htmlFor="booking-open">
          <Input
            id="booking-open"
            type="time"
            disabled={!canEdit}
            value={form.openTime}
            onChange={(e) => set({ openTime: e.target.value })}
          />
        </Field>
        <Field label="Closes at" htmlFor="booking-close">
          <Input
            id="booking-close"
            type="time"
            disabled={!canEdit}
            value={form.closeTime}
            onChange={(e) => set({ closeTime: e.target.value })}
          />
        </Field>
        <Field label="Slot length (minutes)" htmlFor="booking-slot-minutes">
          <Input
            id="booking-slot-minutes"
            type="number"
            min={5}
            max={240}
            disabled={!canEdit}
            value={form.slotMinutes}
            onChange={(e) => set({ slotMinutes: Number(e.target.value) })}
          />
        </Field>
      </div>
      <h3 className="mt-4 text-sm font-semibold text-slate-900">Booking online (the website and the table sign-in page)</h3>
      <p className="text-xs text-slate-500">Staff can still book any free time here, whatever these say.</p>
      <div className="mt-2 grid gap-3 sm:grid-cols-3">
        <Field label="Book up to (days ahead)" htmlFor="booking-days-ahead" hint="1 to 180 days">
          <Input
            id="booking-days-ahead"
            type="number"
            min={1}
            max={180}
            disabled={!canEdit}
            value={form.maxDaysAhead ?? 30}
            onChange={(e) => set({ maxDaysAhead: Number(e.target.value) })}
          />
        </Field>
        <Field label="Minimum notice (minutes)" htmlFor="booking-notice" hint="Times sooner than this show as Not available. 0 to 1440.">
          <Input
            id="booking-notice"
            type="number"
            min={0}
            max={1440}
            step={15}
            disabled={!canEdit}
            value={form.minNoticeMinutes ?? 60}
            onChange={(e) => set({ minNoticeMinutes: Number(e.target.value) })}
          />
        </Field>
        <Field label="Largest party online" htmlFor="booking-max-party" hint="Bigger groups are asked to call. 1 to 100.">
          <Input
            id="booking-max-party"
            type="number"
            min={1}
            max={100}
            disabled={!canEdit}
            value={form.maxPartySize ?? 10}
            onChange={(e) => set({ maxPartySize: Number(e.target.value) })}
          />
        </Field>
      </div>
      <div className="mt-4 flex items-start justify-between gap-3 rounded-lg bg-slate-50 p-3">
        <div>
          <label htmlFor="booking-show-pos" className="text-sm font-semibold text-slate-900">
            Show bookings in the POS
          </label>
          <p className="text-xs text-slate-500">
            A Bookings button in the POS lists today's and the next 6 days' bookings, and the cashier seats a booked party
            at its table. Off: the POS has no Bookings button (Reserved marks on the tables still show).
          </p>
        </div>
        <Switch
          id="booking-show-pos"
          disabled={!canEdit}
          checked={form.showInPos !== false}
          onChange={(v) => set({ showInPos: v })}
        />
      </div>
      <ErrorText>{error}</ErrorText>
      {canEdit && (
        <div className="mt-3 flex items-center gap-3">
          <Button
            type="button"
            disabled={save.isPending || !draft}
            onClick={async () => {
              setError(null);
              try {
                await save.mutateAsync(form);
                setDraft(null);
                setSaved(true);
              } catch (err) {
                setError(extractErrorMessage(err));
              }
            }}
          >
            Save settings
          </Button>
          {saved && <span className="text-sm font-medium text-emerald-700">Saved</span>}
        </div>
      )}
    </Card>
  );
}

function BookingRow({ booking, canEdit }: { booking: Booking; canEdit: boolean }) {
  const [confirming, setConfirming] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const seat = useSeatBooking();
  const noShow = useNoShowBooking();
  const [error, setError] = useState<string | null>(null);

  async function run(action: () => Promise<unknown>) {
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(extractErrorMessage(err));
    }
  }

  return (
    <>
      <tr className="border-t border-slate-100">
        <td className="tabular-nums whitespace-nowrap">{formatSlot(booking.slotStart, booking.slotEnd)}</td>
        <td>{booking.customerName}</td>
        <td className="tabular-nums whitespace-nowrap">
          <span className="inline-flex items-center gap-1">
            <Phone size={14} className="text-slate-400" aria-hidden="true" />
            {booking.phoneDisplay ?? booking.phone}
          </span>
        </td>
        <td className="text-right tabular-nums">
          <span className="inline-flex items-center gap-1">
            <Users size={14} className="text-slate-400" aria-hidden="true" />
            {booking.partySize}
          </span>
        </td>
        <td>{booking.tableCode ?? "-"}</td>
        <td>
          <Badge tone={STATUS_TONE[booking.status]} dot>
            {STATUS_LABEL[booking.status]}
          </Badge>
        </td>
        {canEdit && (
          <td>
            <div className="flex flex-wrap justify-end gap-2">
              {(booking.status === "pending" || booking.status === "confirmed") && (
                <Button size="sm" variant="secondary" onClick={() => setConfirming(true)}>
                  {booking.status === "confirmed" ? "Change table" : "Confirm"}
                </Button>
              )}
              {booking.status === "confirmed" && (
                <Button size="sm" variant="secondary" onClick={() => run(() => seat.mutateAsync(booking._id))}>
                  Seat
                </Button>
              )}
              {(booking.status === "pending" || booking.status === "confirmed") && (
                <Button size="sm" variant="ghost" onClick={() => run(() => noShow.mutateAsync(booking._id))}>
                  No-show
                </Button>
              )}
              {(booking.status === "pending" || booking.status === "confirmed") && (
                <Button size="sm" variant="ghost" onClick={() => setCancelling(true)}>
                  Cancel
                </Button>
              )}
            </div>
          </td>
        )}
      </tr>
      {error && (
        <tr>
          <td colSpan={7}>
            <ErrorText>{error}</ErrorText>
          </td>
        </tr>
      )}
      {confirming && <ConfirmBookingDialog booking={booking} onClose={() => setConfirming(false)} />}
      {cancelling && (
        <CancelBookingDialog
          booking={{ id: booking._id, name: booking.customerName, when: `${formatDate(booking.bookingDate)}, ${formatSlot(booking.slotStart, booking.slotEnd)}` }}
          onClose={() => setCancelling(false)}
        />
      )}
    </>
  );
}

export default function Bookings() {
  const canEdit = useCanEdit("bookings");
  const [date, setDate] = useState(todayIst());
  const [creating, setCreating] = useState(false);
  const bookings = useBookings(date);
  const list = (bookings.data?.bookings ?? NO_BOOKINGS).filter((b) => b.status !== "cancelled");

  const tourSteps: TourStep[] = useMemo(
    () => [
      {
        target: "booking-settings",
        title: "Booking settings",
        description: "Turn bookings on or off, and set the hours and slot length guests can book into.",
      },
      {
        target: "booking-date",
        title: "Pick a date",
        description: "See the bookings for any day.",
      },
      ...(canEdit
        ? [
            {
              target: "booking-new",
              title: "New booking",
              description: "Take a booking over the phone or in person - pick an open time slot and a party size.",
            },
          ]
        : []),
      {
        target: "booking-list",
        title: "Bookings for this day",
        description:
          "Confirm a booking to a table, seat the guest when they arrive, or mark it cancelled/no-show. A confirmed booking holds its table until seated.",
      },
    ],
    [canEdit]
  );
  usePageTour(tourSteps);

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-5 sm:gap-6">
      <PageHeader
        title="Table Bookings"
        description="Bookings are taken over the phone or in person. A confirmed booking holds its table until the guest is seated."
      />
      <SettingsCard canEdit={canEdit} />
      <Card data-tour="booking-list">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <Field label="Date" htmlFor="booking-date" className="w-48">
            <Input id="booking-date" data-tour="booking-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </Field>
          {canEdit && (
            <Button type="button" data-tour="booking-new" onClick={() => setCreating(true)}>
              New booking
            </Button>
          )}
        </div>
        <ErrorText>{bookings.error ? extractErrorMessage(bookings.error) : null}</ErrorText>
        {list.length === 0 ? (
          <EmptyState icon={CalendarClock} title="No bookings for this date" />
        ) : (
          <TableWrap>
            <table className="w-full min-w-[48rem] text-sm">
              <thead>
                <tr>
                  <th>Time</th>
                  <th>Guest</th>
                  <th>Phone</th>
                  <th className="text-right">Party</th>
                  <th>Table</th>
                  <th>Status</th>
                  {canEdit && <th className="text-right">Actions</th>}
                </tr>
              </thead>
              <tbody>
                {list.map((b) => (
                  <BookingRow key={b._id} booking={b} canEdit={canEdit} />
                ))}
              </tbody>
            </table>
          </TableWrap>
        )}
      </Card>
      {creating && <NewBookingDialog date={date} onClose={() => setCreating(false)} />}
    </div>
  );
}
