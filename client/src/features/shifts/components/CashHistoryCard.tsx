import { ArrowDownLeft, ArrowUpRight } from "lucide-react";
import { useMemo, useState } from "react";

import { formatIstDateTime, todayIst } from "../../../lib/istDate";
import { DATE_TIME, MONEY, sheet } from "../../../shared/export/excel";
import { ExcelButton } from "../../../shared/ui/ExcelButton";
import { Badge, Button, Card, Input, Select, TableWrap } from "../../../shared/ui/ui";
import { addDays, formatPeriod } from "../../analytics/period";
import type { CashHistoryEntry } from "../api";
import { rupees } from "../format";
import { useCashHistory } from "../queries";

const NO_ENTRIES: CashHistoryEntry[] = [];
const NO_PEOPLE: string[] = [];

/** Quick periods, counted from today in IST like the rest of the reports. */
function quickPeriods() {
  const today = todayIst();
  const [y, m] = today.split("-").map(Number);
  const monthStart = `${y}-${String(m).padStart(2, "0")}-01`;
  const lastMonthEnd = addDays(monthStart, -1);
  return [
    { label: "Today", from: today, to: today },
    { label: "Yesterday", from: addDays(today, -1), to: addDays(today, -1) },
    { label: "Last 7 days", from: addDays(today, -6), to: today },
    { label: "Last 30 days", from: addDays(today, -29), to: today },
    { label: "This month", from: monthStart, to: today },
    { label: "Last month", from: `${lastMonthEnd.slice(0, 8)}01`, to: lastMonthEnd },
    { label: "All dates", from: "", to: "" },
  ];
}

function historySheet(rows: CashHistoryEntry[]) {
  return sheet<CashHistoryEntry>({
    name: "Cash in and out",
    columns: [
      { header: "Date and time", value: (m) => new Date(m.at), format: DATE_TIME, width: 18 },
      { header: "Type", value: (m) => (m.type === "in" ? "Cash in" : "Cash out"), width: 10 },
      { header: "Cash in", value: (m) => (m.type === "in" ? m.amount : null), format: MONEY, width: 12 },
      { header: "Cash out", value: (m) => (m.type === "out" ? m.amount : null), format: MONEY, width: 12 },
      { header: "Reason", value: (m) => m.reason, width: 36 },
      { header: "By", value: (m) => m.byName, width: 16 },
      { header: "Shift opened", value: (m) => new Date(m.shiftOpenedAt), format: DATE_TIME, width: 18 },
    ],
    rows,
  });
}

function TypeBadge({ type }: { type: "in" | "out" }) {
  return type === "in" ? (
    <Badge tone="green">
      <ArrowDownLeft size={12} aria-hidden="true" /> Cash in
    </Badge>
  ) : (
    <Badge tone="red">
      <ArrowUpRight size={12} aria-hidden="true" /> Cash out
    </Badge>
  );
}

const amountClass = (type: "in" | "out") => (type === "in" ? "text-green-700" : "text-red-600");

/**
 * Cash shifts → Cash in / out history: every entry of every shift (taken out for supplies, put in as a top-up, dues paid
 * in cash) with its date, reason and who made it, for any period. Totals cover the whole period, not only the rows shown.
 */
export function CashHistoryCard() {
  // Last 30 days to begin with: a cash audit is mostly about the recent past, and "All dates" is one tap away.
  const [period, setPeriod] = useState(() => {
    const first = quickPeriods()[3];
    return { from: first.from, to: first.to };
  });
  const [type, setType] = useState<"" | "in" | "out">("");
  const [person, setPerson] = useState("");
  const [limit, setLimit] = useState(100);

  const params = useMemo(
    () => ({
      ...(period.from && { from: period.from }),
      ...(period.to && { to: period.to }),
      ...(type && { type }),
      ...(person && { person }),
      limit,
    }),
    [period, type, person, limit]
  );
  const history = useCashHistory(params);
  const rows = history.data?.movements ?? NO_ENTRIES;
  const totals = history.data?.totals;
  const people = history.data?.people ?? NO_PEOPLE;
  const periods = quickPeriods();
  const count = (totals?.inCount ?? 0) + (totals?.outCount ?? 0);
  const filtered = !!(type || person);

  function pick(from: string, to: string) {
    setPeriod({ from, to });
    setLimit(100);
  }

  return (
    <Card data-tour="shift-cash-history">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-slate-900">Cash in / out history</h2>
          <p className="text-sm text-slate-500">
            Every time cash was put in or taken out of the drawer, with the date, the reason and who did it.
          </p>
        </div>
        <ExcelButton fileName="cash-in-out" label="Excel" disabled={rows.length === 0} sheets={() => [historySheet(rows)]} />
      </div>

      <div className="mb-3 flex flex-wrap gap-1.5" role="group" aria-label="Period">
        {periods.map((p) => {
          const active = p.from === period.from && p.to === period.to;
          return (
            <button
              key={p.label}
              type="button"
              aria-pressed={active}
              onClick={() => pick(p.from, p.to)}
              className={`min-h-[36px] rounded-full border px-3 text-sm font-medium ${
                active
                  ? "border-orange-300 bg-orange-50 text-orange-800"
                  : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
              }`}
            >
              {p.label}
            </button>
          );
        })}
      </div>

      <div className="mb-4 flex flex-wrap items-end gap-3">
        <label className="flex flex-col text-sm font-medium text-slate-700">
          From
          <Input
            id="cash-hist-from"
            className="mt-1 !w-40"
            type="date"
            value={period.from}
            max={period.to || undefined}
            onChange={(e) => pick(e.target.value, period.to)}
          />
        </label>
        <label className="flex flex-col text-sm font-medium text-slate-700">
          To
          <Input
            id="cash-hist-to"
            className="mt-1 !w-40"
            type="date"
            value={period.to}
            min={period.from || undefined}
            onChange={(e) => pick(period.from, e.target.value)}
          />
        </label>
        <label className="flex flex-col text-sm font-medium text-slate-700">
          Type
          <Select
            id="cash-hist-type"
            className="mt-1 !w-36"
            value={type}
            onChange={(e) => {
              setType(e.target.value as "" | "in" | "out");
              setLimit(100);
            }}
          >
            <option value="">All</option>
            <option value="in">Cash in</option>
            <option value="out">Cash out</option>
          </Select>
        </label>
        <label className="flex flex-col text-sm font-medium text-slate-700">
          Person
          <Select
            id="cash-hist-person"
            className="mt-1 !w-44"
            value={person}
            onChange={(e) => {
              setPerson(e.target.value);
              setLimit(100);
            }}
          >
            <option value="">Everyone</option>
            {/* Keep a person that is picked but has no entries in a newly chosen period, so the pick does not vanish. */}
            {person && !people.includes(person) && <option value={person}>{person}</option>}
            {people.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </Select>
        </label>
        {filtered && (
          <Button
            variant="secondary"
            onClick={() => {
              setType("");
              setPerson("");
            }}
          >
            Clear filters
          </Button>
        )}
      </div>

      <dl className="mb-4 grid grid-cols-3 gap-3 rounded-lg border border-slate-200 bg-slate-50/60 p-3 text-sm">
        <div>
          <dt className="text-slate-500">Cash in{totals ? ` (${totals.inCount})` : ""}</dt>
          <dd className="font-semibold tabular-nums text-green-700">{rupees(totals?.cashIn)}</dd>
        </div>
        <div>
          <dt className="text-slate-500">Cash out{totals ? ` (${totals.outCount})` : ""}</dt>
          <dd className="font-semibold tabular-nums text-red-600">{rupees(totals?.cashOut)}</dd>
        </div>
        <div>
          <dt className="text-slate-500">Net</dt>
          <dd className="font-semibold tabular-nums text-slate-900">
            {(totals?.net ?? 0) < 0 ? "-" : ""}
            {rupees(Math.abs(totals?.net ?? 0))}
          </dd>
        </div>
      </dl>
      <p className="mb-3 text-xs text-slate-500">
        {period.from || period.to
          ? `${formatPeriod(period.from || period.to, period.to || period.from)} (business days)`
          : "All dates"}
        {" · "}
        {count} entr{count === 1 ? "y" : "ies"}
      </p>

      {/* Desktop: a table. Phones: one card per entry, so nothing needs sideways scrolling. */}
      <div className="hidden md:block">
        <TableWrap>
          <table className="w-full min-w-[44rem] text-sm">
            <thead>
              <tr>
                <th>Date and time</th>
                <th>Type</th>
                <th className="text-right">Amount</th>
                <th>Reason</th>
                <th>By</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((m, i) => (
                <tr key={`${m.shiftId}-${m.at}-${i}`} className="border-t border-slate-100">
                  <td className="whitespace-nowrap">{formatIstDateTime(m.at)}</td>
                  <td>
                    <TypeBadge type={m.type} />
                  </td>
                  <td className={`text-right font-medium tabular-nums ${amountClass(m.type)}`}>
                    {m.type === "in" ? "+" : "-"}
                    {rupees(m.amount)}
                  </td>
                  <td className="max-w-[22rem] break-words text-slate-700">{m.reason}</td>
                  <td>{m.byName || <span className="text-slate-400">-</span>}</td>
                </tr>
              ))}
              {rows.length === 0 && (
                <tr>
                  <td colSpan={5} className="py-10 text-center text-sm text-slate-500">
                    {history.isLoading ? "Loading..." : "No cash was put in or taken out in this period"}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </TableWrap>
      </div>
      <ul className="flex flex-col gap-2 md:hidden" role="list">
        {rows.map((m, i) => (
          <li key={`${m.shiftId}-${m.at}-${i}`} className="rounded-lg border border-slate-200 p-3">
            <div className="flex items-center justify-between gap-2">
              <TypeBadge type={m.type} />
              <span className={`font-semibold tabular-nums ${amountClass(m.type)}`}>
                {m.type === "in" ? "+" : "-"}
                {rupees(m.amount)}
              </span>
            </div>
            <p className="mt-1.5 break-words text-sm text-slate-800">{m.reason}</p>
            <p className="mt-0.5 text-xs text-slate-500">
              {formatIstDateTime(m.at)}
              {m.byName && ` · ${m.byName}`}
            </p>
          </li>
        ))}
        {rows.length === 0 && (
          <li className="py-8 text-center text-sm text-slate-500">
            {history.isLoading ? "Loading..." : "No cash was put in or taken out in this period"}
          </li>
        )}
      </ul>

      {count > rows.length && limit < 2000 && (
        <div className="mt-3 text-center">
          <Button variant="secondary" loading={history.isFetching} onClick={() => setLimit((n) => Math.min(2000, n + 100))}>
            Show more ({count - rows.length} left)
          </Button>
        </div>
      )}
    </Card>
  );
}
