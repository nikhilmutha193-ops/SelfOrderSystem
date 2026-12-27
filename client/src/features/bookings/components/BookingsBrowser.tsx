import { CalendarClock, CalendarDays, History, Inbox, Phone, Users } from "lucide-react";
import { Fragment, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";

import { formatIstDateTime, todayIst } from "../../../lib/istDate";
import type { Booking, BrowsedBooking } from "../../../lib/types";
import { extractErrorMessage } from "../../../shared/api/client";
import { DATE_TIME, sheet } from "../../../shared/export/excel";
import { ExcelButton } from "../../../shared/ui/ExcelButton";
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorText,
  Field,
  Input,
  SearchInput,
  Select,
  Skeleton,
  TableWrap,
  Tabs,
} from "../../../shared/ui/ui";
import { formatDate, formatSlot } from "../format";
import { useBookings, useBookingsBrowse, useNoShowBooking, useSeatBooking } from "../queries";
import { dayWord, sourceLabel, STATUS_LABEL, STATUS_TONE } from "../status";
import { ConfirmBookingDialog, NewBookingDialog } from "./BookingDialogs";
import { CancelBookingDialog } from "./CancelBookingDialog";

type Tab = "requests" | "upcoming" | "date" | "history";
const TABS: Tab[] = ["requests", "upcoming", "date", "history"];
const HISTORY_PAGE = 100;

const addDays = (date: string, days: number) => {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
};

/** A plain booking (the By date list) as a list row. */
const asBrowsed = (b: Booking, now: number): BrowsedBooking => {
  const ended = new Date(b.slotEnd).getTime() <= now;
  const open = b.status === "pending" || b.status === "confirmed";
  return { ...b, outcome: open && ended ? "not_seated" : b.status, late: open && !ended && new Date(b.slotStart).getTime() <= now };
};

function Actions({ booking, canEdit, today }: { booking: BrowsedBooking; canEdit: boolean; today: string }) {
  const [confirming, setConfirming] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const seat = useSeatBooking();
  const noShow = useNoShowBooking();
  const [error, setError] = useState<string | null>(null);
  const open = booking.outcome === "pending" || booking.outcome === "confirmed";
  if (!canEdit || !open) return null;

  async function run(action: () => Promise<unknown>) {
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(extractErrorMessage(err));
    }
  }

  return (
    <div className="flex flex-col items-stretch gap-1 md:items-end">
      <div className="flex flex-wrap gap-2 md:justify-end">
        <Button size="sm" variant={booking.status === "pending" ? "primary" : "secondary"} onClick={() => setConfirming(true)}>
          {booking.status === "confirmed" ? "Change table" : "Confirm"}
        </Button>
        {booking.status === "confirmed" && booking.bookingDate === today && (
          <Button size="sm" variant="secondary" loading={seat.isPending} onClick={() => run(() => seat.mutateAsync(booking._id))}>
            Seat
          </Button>
        )}
        <Button size="sm" variant="ghost" onClick={() => run(() => noShow.mutateAsync(booking._id))}>
          No-show
        </Button>
        <Button size="sm" variant="ghost" onClick={() => setCancelling(true)}>
          Cancel
        </Button>
      </div>
      <ErrorText>{error}</ErrorText>
      {confirming && <ConfirmBookingDialog booking={booking} onClose={() => setConfirming(false)} />}
      {cancelling && (
        <CancelBookingDialog
          booking={{
            id: booking._id,
            name: booking.customerName,
            when: `${formatDate(booking.bookingDate)}, ${formatSlot(booking.slotStart, booking.slotEnd)}`,
          }}
          onClose={() => setCancelling(false)}
        />
      )}
    </div>
  );
}

function StatusBadge({ booking }: { booking: BrowsedBooking }) {
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      <Badge tone={STATUS_TONE[booking.outcome]} dot>
        {STATUS_LABEL[booking.outcome]}
      </Badge>
      {booking.late && <Badge tone="red">Late</Badge>}
    </span>
  );
}

/** What happened to a past booking, and when. */
function historyDetail(b: BrowsedBooking): string {
  if (b.outcome === "seated") return b.seatedAt ? `Seated ${formatIstDateTime(b.seatedAt)}` : "Seated";
  if (b.outcome === "cancelled") {
    return `${b.cancelReason || "Cancelled"}${b.cancelledAt ? ` · ${formatIstDateTime(b.cancelledAt)}` : ""}`;
  }
  if (b.outcome === "no_show") return b.cancelledAt ? `Marked ${formatIstDateTime(b.cancelledAt)}` : "Marked as a no-show";
  if (b.outcome === "not_seated") return b.status === "confirmed" ? "Confirmed, never seated" : "Never confirmed";
  return "";
}

function BookingList({
  rows,
  canEdit,
  today,
  mode,
}: {
  rows: BrowsedBooking[];
  canEdit: boolean;
  today: string;
  mode: Tab;
}) {
  const showDate = mode !== "date";
  const grouped = mode === "upcoming";
  const history = mode === "history";
  const groupLabel = (date: string) => {
    const word = dayWord(date, today);
    return word ? `${word} · ${formatDate(date)}` : formatDate(date);
  };
  const withGroups = rows.map((b, i) => ({ b, group: grouped && (i === 0 || rows[i - 1].bookingDate !== b.bookingDate) }));
  const actionsColumn = canEdit && !history;

  return (
    <>
      {/* Phones: a card per booking. */}
      <ul className="flex flex-col gap-2 md:hidden" data-testid="booking-cards">
        {withGroups.map(({ b, group }) => (
          <Fragment key={b._id}>
            {group && <li className="pt-2 text-xs font-semibold tracking-wide text-slate-500 uppercase">{groupLabel(b.bookingDate)}</li>}
            <li className="rounded-xl border border-slate-200 p-3" data-testid="booking-item">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-semibold text-slate-900">{b.customerName}</p>
                  <p className="text-sm text-slate-600 tabular-nums">
                    {showDate && !grouped && `${formatDate(b.bookingDate)}, `}
                    {formatSlot(b.slotStart, b.slotEnd)}
                  </p>
                </div>
                <StatusBadge booking={b} />
              </div>
              <p className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-sm text-slate-600">
                <a className="inline-flex items-center gap-1 tabular-nums" href={`tel:${b.phone}`}>
                  <Phone size={13} aria-hidden="true" />
                  {b.phoneDisplay ?? b.phone}
                </a>
                <span className="inline-flex items-center gap-1">
                  <Users size={13} aria-hidden="true" />
                  {b.partySize}
                </span>
                {b.tableCode && <span>Table {b.tableCode}</span>}
              </p>
              {b.notes && <p className="mt-1 text-sm text-slate-700">“{b.notes}”</p>}
              <p className="mt-1 text-xs text-slate-500">
                {sourceLabel(b.createdByName)} · asked {formatIstDateTime(b.createdAt)}
              </p>
              {history && historyDetail(b) && <p className="mt-1 text-xs text-slate-600">{historyDetail(b)}</p>}
              {actionsColumn && (
                <div className="mt-2">
                  <Actions booking={b} canEdit={canEdit} today={today} />
                </div>
              )}
            </li>
          </Fragment>
        ))}
      </ul>

      {/* From md: a table. */}
      <div className="hidden md:block">
        <TableWrap>
          <table className="w-full min-w-[56rem] text-sm" data-testid="booking-table">
            <thead>
              <tr>
                <th>{showDate ? "When" : "Time"}</th>
                <th>Guest</th>
                <th>Phone</th>
                <th className="text-right">Party</th>
                <th>Table</th>
                <th>{history ? "What happened" : "Status"}</th>
                <th>From</th>
                {actionsColumn && <th className="text-right">Actions</th>}
              </tr>
            </thead>
            <tbody>
              {withGroups.map(({ b, group }) => (
                <Fragment key={b._id}>
                  {group && (
                    <tr>
                      <td colSpan={actionsColumn ? 8 : 7} className="bg-slate-50 text-xs font-semibold tracking-wide text-slate-600 uppercase">
                        {groupLabel(b.bookingDate)}
                      </td>
                    </tr>
                  )}
                  <tr className="border-t border-slate-100 align-top">
                    <td className="whitespace-nowrap tabular-nums">
                      {showDate && !grouped && <span className="block font-medium text-slate-900">{formatDate(b.bookingDate)}</span>}
                      {formatSlot(b.slotStart, b.slotEnd)}
                    </td>
                    <td>
                      <p className="font-medium text-slate-900">{b.customerName}</p>
                      {b.notes && <p className="max-w-[16rem] text-xs text-slate-600">“{b.notes}”</p>}
                    </td>
                    <td className="whitespace-nowrap tabular-nums">{b.phoneDisplay ?? b.phone}</td>
                    <td className="text-right tabular-nums">{b.partySize}</td>
                    <td>{b.tableCode ?? "-"}</td>
                    <td>
                      <StatusBadge booking={b} />
                      {history && historyDetail(b) && <p className="mt-1 max-w-[14rem] text-xs text-slate-600">{historyDetail(b)}</p>}
                    </td>
                    <td className="text-xs text-slate-600">
                      {sourceLabel(b.createdByName)}
                      <span className="block text-slate-400">{formatIstDateTime(b.createdAt)}</span>
                    </td>
                    {actionsColumn && (
                      <td>
                        <Actions booking={b} canEdit={canEdit} today={today} />
                      </td>
                    )}
                  </tr>
                </Fragment>
              ))}
            </tbody>
          </table>
        </TableWrap>
      </div>
    </>
  );
}

/** The bookings list of the admin page: Requests, Upcoming, By date and History. */
export function BookingsBrowser({ canEdit }: { canEdit: boolean }) {
  const [params, setParams] = useSearchParams();
  const fromUrl = params.get("tab") as Tab | null;
  const [tab, setTab] = useState<Tab>(fromUrl && TABS.includes(fromUrl) ? fromUrl : "requests");
  const [date, setDate] = useState(todayIst());
  const [creating, setCreating] = useState(false);
  const [search, setSearch] = useState("");
  const [historyTo, setHistoryTo] = useState(todayIst());
  const [historyFrom, setHistoryFrom] = useState(addDays(todayIst(), -29));
  const [status, setStatus] = useState("");
  const [limit, setLimit] = useState(HISTORY_PAGE);
  const q = search.trim();

  const browseView = tab === "date" ? "requests" : tab;
  const browse = useBookingsBrowse(
    browseView === "history"
      ? { view: "history", from: historyFrom, to: historyTo, status: status || undefined, q: q || undefined, limit }
      : { view: browseView, q: q || undefined, limit: 300 },
  );
  const byDate = useBookings(tab === "date" ? date : undefined);

  // With no tab in the address, open on Upcoming when there are no requests waiting.
  const [defaulted, setDefaulted] = useState(!!fromUrl);
  useEffect(() => {
    if (defaulted || !browse.data) return;
    setDefaulted(true);
    if (browse.data.counts.requests === 0) setTab("upcoming");
  }, [browse.data, defaulted]);

  const choose = (next: Tab) => {
    setTab(next);
    setDefaulted(true);
    setParams(
      (p) => {
        const copy = new URLSearchParams(p);
        copy.set("tab", next);
        return copy;
      },
      { replace: true },
    );
  };

  const today = browse.data?.today ?? todayIst();
  const now = Date.now();
  const rows = useMemo(() => {
    if (tab !== "date") return browse.data?.bookings ?? [];
    const list = (byDate.data?.bookings ?? []).filter((b) => b.status !== "cancelled").map((b) => asBrowsed(b, now));
    if (!q) return list;
    const needle = q.toLowerCase();
    return list.filter((b) => b.customerName.toLowerCase().includes(needle) || b.phone.includes(q.replace(/\D/g, "") || "\u0000"));
    // `now` only matters per render of this list.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, browse.data, byDate.data, q]);
  const counts = browse.data?.counts;
  const loading = tab === "date" ? !byDate.data && !byDate.error : !browse.data && !browse.error;
  const error = tab === "date" ? byDate.error : browse.error;

  const empty: Record<Tab, string> = {
    requests: q ? "No request matches the search" : "No booking requests are waiting",
    upcoming: q ? "No upcoming booking matches the search" : "No upcoming bookings",
    date: "No bookings for this date",
    history: "No past bookings in this period",
  };

  return (
    <Card data-tour="booking-list" data-testid="bookings-browser">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <Tabs
          value={tab}
          onChange={choose}
          items={[
            { value: "requests", label: "Requests", icon: Inbox, count: counts?.requests ?? null },
            { value: "upcoming", label: "Upcoming", icon: CalendarClock, count: counts?.upcoming ?? null },
            { value: "date", label: "By date", icon: CalendarDays },
            { value: "history", label: "History", icon: History },
          ]}
        />
        {canEdit && (
          <Button type="button" data-tour="booking-new" onClick={() => setCreating(true)}>
            New booking
          </Button>
        )}
      </div>

      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end">
        {tab === "date" && (
          <Field label="Date" htmlFor="booking-date" className="sm:w-48">
            <Input id="booking-date" data-tour="booking-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </Field>
        )}
        {tab === "history" && (
          <>
            <Field label="From" htmlFor="booking-history-from" className="sm:w-44">
              <Input
                id="booking-history-from"
                type="date"
                value={historyFrom}
                max={historyTo}
                onChange={(e) => {
                  setHistoryFrom(e.target.value);
                  setLimit(HISTORY_PAGE);
                }}
              />
            </Field>
            <Field label="To" htmlFor="booking-history-to" className="sm:w-44">
              <Input
                id="booking-history-to"
                type="date"
                value={historyTo}
                min={historyFrom}
                onChange={(e) => {
                  setHistoryTo(e.target.value);
                  setLimit(HISTORY_PAGE);
                }}
              />
            </Field>
            <Field label="What happened" htmlFor="booking-history-status" className="sm:w-44">
              <Select
                id="booking-history-status"
                value={status}
                onChange={(e) => {
                  setStatus(e.target.value);
                  setLimit(HISTORY_PAGE);
                }}
              >
                <option value="">Everything</option>
                <option value="seated">Seated</option>
                <option value="cancelled">Cancelled</option>
                <option value="no_show">No-show</option>
                <option value="not_seated">Not seated</option>
              </Select>
            </Field>
          </>
        )}
        <SearchInput
          className="sm:min-w-[14rem] sm:flex-1"
          aria-label="Search by name or mobile"
          placeholder="Search by name or mobile"
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setLimit(HISTORY_PAGE);
          }}
        />
        {tab === "history" && (
          <ExcelButton
            fileName={`bookings-history-${historyFrom}-to-${historyTo}`}
            disabled={rows.length === 0}
            sheets={() => [
              sheet({
                name: "Bookings history",
                rows,
                columns: [
                  { header: "Date", value: (b) => b.bookingDate, width: 12 },
                  { header: "Time", value: (b) => formatSlot(b.slotStart, b.slotEnd), width: 20 },
                  { header: "Guest", value: (b) => b.customerName, width: 22 },
                  { header: "Mobile", value: (b) => b.phoneDisplay ?? b.phone, width: 18 },
                  { header: "Guests", value: (b) => b.partySize },
                  { header: "Table", value: (b) => b.tableCode ?? "" },
                  { header: "What happened", value: (b) => STATUS_LABEL[b.outcome], width: 14 },
                  { header: "Details", value: (b) => historyDetail(b), width: 34 },
                  { header: "Note", value: (b) => b.notes ?? "", width: 30 },
                  { header: "From", value: (b) => sourceLabel(b.createdByName), width: 18 },
                  { header: "Asked", value: (b) => new Date(b.createdAt), format: DATE_TIME, width: 18 },
                ],
              }),
            ]}
          />
        )}
      </div>

      <ErrorText>{error ? extractErrorMessage(error) : null}</ErrorText>
      {loading ? (
        <Skeleton className="h-40 rounded-xl" />
      ) : rows.length === 0 ? (
        <EmptyState icon={CalendarClock} title={empty[tab]} />
      ) : (
        <BookingList rows={rows} canEdit={canEdit} today={today} mode={tab} />
      )}

      {tab === "history" && browse.data && rows.length > 0 && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-sm text-slate-600">
          <span>
            Showing {rows.length} of {browse.data.total}
          </span>
          {browse.data.hasMore && (
            <Button type="button" size="sm" variant="secondary" loading={browse.isFetching} onClick={() => setLimit((n) => n + HISTORY_PAGE)}>
              Show more
            </Button>
          )}
        </div>
      )}
      {creating && <NewBookingDialog date={tab === "date" ? date : today} onClose={() => setCreating(false)} />}
    </Card>
  );
}
