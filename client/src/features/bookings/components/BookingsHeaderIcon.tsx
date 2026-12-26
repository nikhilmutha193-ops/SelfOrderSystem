import { CalendarClock } from "lucide-react";
import { Link } from "react-router-dom";

import { can, useAdmin } from "../../../lib/adminAuth";
import { useBookingSummary } from "../queries";

/**
 * The calendar icon in the admin header: opens Bookings, with today's bookings still to seat as a number (red when one
 * is late) and an amber dot for requests waiting to be confirmed. Only for logins with Bookings access, while table
 * booking is on.
 */
export default function BookingsHeaderIcon() {
  const { profile } = useAdmin();
  const allowed = can(profile, "bookings");
  const summary = useBookingSummary(allowed).data;
  if (!allowed || !summary?.enabled) return null;
  const parts = [
    `${summary.today} booking${summary.today === 1 ? "" : "s"} today${summary.late ? " (one is late)" : ""}`,
    ...(summary.pending ? [`${summary.pending} request${summary.pending === 1 ? "" : "s"} to confirm`] : []),
  ];
  const label = `Table bookings: ${parts.join(" · ")}`;
  return (
    <Link
      to="/admin/bookings"
      aria-label={label}
      title={label}
      data-testid="header-bookings"
      className="relative hidden h-11 items-center gap-2 rounded-lg px-2.5 text-sm font-medium text-slate-600 hover:bg-slate-100 sm:inline-flex sm:h-10 sm:px-3"
    >
      <CalendarClock size={20} aria-hidden="true" />
      <span className="hidden 2xl:inline">Bookings</span>
      {summary.today > 0 && (
        <span
          className={`flex h-5 min-w-5 items-center justify-center rounded-md px-1 text-[11px] font-bold text-white ${
            summary.late ? "bg-red-600" : "bg-violet-600"
          }`}
        >
          {summary.today}
        </span>
      )}
      {summary.pending > 0 && (
        <span aria-hidden="true" className="absolute right-1 top-1.5 h-2.5 w-2.5 rounded-full bg-amber-400 ring-2 ring-white" />
      )}
    </Link>
  );
}
