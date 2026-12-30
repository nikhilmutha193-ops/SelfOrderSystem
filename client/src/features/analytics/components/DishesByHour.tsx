import { Clock, X } from "lucide-react";
import { useMemo, useState } from "react";

import type { DishesByHourReport, HourRange, HourlyDish } from "../../../lib/types";
import { extractErrorMessage } from "../../../shared/api/client";
import { MONEY, sheet } from "../../../shared/export/excel";
import { ExcelButton } from "../../../shared/ui/ExcelButton";
import {
  EmptyState,
  ErrorText,
  IconButton,
  SearchInput,
  Select,
  Skeleton,
  TableWrap,
} from "../../../shared/ui/ui";
import { formatPeriod } from "../period";
import { hourLabel, hourRangeText, hourSlotLabel } from "../hours";
import { useDishesByHour } from "../queries";
import { Section } from "./Collapsible";

const rupee = (n: number) => `₹${n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const plates = (n: number) => `${n} plate${n === 1 ? "" : "s"}`;
const NO_DISHES: HourlyDish[] = [];

type SortBy = "plates" | "name";

function matches(dish: HourlyDish, search: string) {
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  const text = `${dish.name} ${dish.category}`.toLowerCase();
  return words.every((w) => text.includes(w));
}

/** The dishes of one hour, most plates first. */
function dishesIn(dishes: HourlyDish[], hour: number) {
  return dishes
    .map((d) => ({ dish: d, count: d.byHour[String(hour)] ?? 0 }))
    .filter((r) => r.count > 0)
    .sort((a, b) => b.count - a.count || a.dish.name.localeCompare(b.dish.name));
}

function HourBars({
  report,
  selected,
  onSelect,
}: {
  report: DishesByHourReport;
  selected: number | null;
  onSelect: (hour: number | null) => void;
}) {
  const max = Math.max(1, ...report.byHour.map((h) => h.quantity));
  return (
    <div className="relative -mx-1 overflow-x-auto px-1 pb-1">
      <div className="flex min-w-max items-end gap-1.5" role="list" aria-label="Plates by hour">
        {report.byHour.map((h) => {
          const active = selected === h.hour;
          return (
            <button
              key={h.hour}
              type="button"
              role="listitem"
              aria-pressed={active}
              data-testid="hour-bar"
              title={`${hourSlotLabel(h.hour)}: ${plates(h.quantity)}, ${h.orders} order${h.orders === 1 ? "" : "s"}, ${rupee(h.revenue)}`}
              onClick={() => onSelect(active ? null : h.hour)}
              className={`flex w-12 flex-col items-center gap-1 rounded-lg px-1 pt-1 pb-1.5 text-[11px] ${
                active ? "bg-orange-50 ring-2 ring-orange-500" : "hover:bg-slate-50"
              }`}
            >
              <span className="font-semibold text-slate-800 tabular-nums">{h.quantity}</span>
              <span className="flex h-20 w-full items-end justify-center">
                <span
                  className={`w-6 rounded-t ${active ? "bg-orange-600" : "bg-orange-400"}`}
                  style={{ height: `${Math.max(6, (h.quantity / max) * 100)}%` }}
                />
              </span>
              <span className="whitespace-nowrap text-slate-500">{hourLabel(h.hour)}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

function HourDetail({
  report,
  dishes,
  hour,
  onClose,
}: {
  report: DishesByHourReport;
  dishes: HourlyDish[];
  hour: number;
  onClose?: () => void;
}) {
  const slot = report.byHour.find((h) => h.hour === hour);
  const rows = dishesIn(dishes, hour);
  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3" data-testid="hour-detail">
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="font-semibold text-slate-900">{hourSlotLabel(hour)}</p>
          {slot && (
            <p className="text-xs text-slate-500">
              {plates(slot.quantity)} · {slot.orders} order{slot.orders === 1 ? "" : "s"} · {rupee(slot.revenue)}
            </p>
          )}
        </div>
        {onClose && <IconButton icon={X} label="Close" size="sm" onClick={onClose} />}
      </div>
      {rows.length === 0 ? (
        <p className="mt-2 text-sm text-slate-500">No dish matches the search in this hour.</p>
      ) : (
        <ol className="mt-2 divide-y divide-slate-200/70">
          {rows.map(({ dish, count }, i) => (
            <li key={dish.key} className="flex items-center gap-2 py-1.5 text-sm">
              <span className="w-5 text-right text-xs text-slate-400 tabular-nums">{i + 1}</span>
              <span className="min-w-0 flex-1 truncate text-slate-800">{dish.name}</span>
              <span className="font-semibold text-slate-900 tabular-nums">{count}</span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

export function DishesByHour({ from, to, hours }: { from: string; to: string; hours: HourRange | null }) {
  const query = useDishesByHour(from, to, hours);
  const report = query.data;
  const [search, setSearch] = useState("");
  const [sortBy, setSortBy] = useState<SortBy>("plates");
  const [picked, setPicked] = useState<number | null>(null);

  const all = report?.dishes ?? NO_DISHES;
  const dishes = useMemo(() => {
    const shown = search.trim() ? all.filter((d) => matches(d, search)) : all;
    return sortBy === "name" ? [...shown].sort((a, b) => a.name.localeCompare(b.name)) : shown;
  }, [all, search, sortBy]);

  const selected = picked != null && report?.activeHours.includes(picked) ? picked : null;
  const columnTotal = (hour: number) => dishes.reduce((sum, d) => sum + (d.byHour[String(hour)] ?? 0), 0);

  return (
    <Section
      id="me-by-hour"
      data-testid="dishes-by-hour"
        summary={
          report && report.byHour.length
            ? `${report.totals.quantity} plates of ${report.totals.dishes} dishes · busiest ${hourSlotLabel(
                report.byHour.reduce((b, h) => (h.quantity > b.quantity ? h : b)).hour
              )}`
            : undefined
        }
        icon={Clock}
        title="Dishes by hour"
        description={
          report
            ? `Plates of each dish by the hour its KOT went to the kitchen, from paid bills of ${formatPeriod(report.from, report.to)}, ${hourRangeText(report.hours)}. Refunded plates are left out; free plates are counted.`
            : "Plates of each dish by the hour its KOT went to the kitchen."
        }
        actions={
          <ExcelButton
            fileName={`dishes-by-hour-${from}-to-${to}`}
            disabled={!report || report.dishes.length === 0}
            sheets={() =>
              report
                ? [
                    sheet({
                      name: "Dishes by hour",
                      rows: dishes,
                      columns: [
                        { header: "Dish", value: (d) => d.name, width: 28 },
                        { header: "Category", value: (d) => d.category, width: 18 },
                        ...report.activeHours.map((h) => ({
                          header: hourSlotLabel(h),
                          value: (d: HourlyDish) => d.byHour[String(h)] ?? 0,
                          width: 14,
                        })),
                        { header: "Total plates", value: (d) => d.quantity, width: 12 },
                        { header: "Amount", value: (d) => d.revenue, format: MONEY, width: 12 },
                        {
                          header: "Busiest hour",
                          value: (d) => (d.peakHour == null ? "" : hourSlotLabel(d.peakHour)),
                          width: 16,
                        },
                      ],
                    }),
                    sheet({
                      name: "Hours",
                      rows: report.byHour,
                      columns: [
                        { header: "Hour", value: (h) => hourSlotLabel(h.hour), width: 16 },
                        { header: "Plates", value: (h) => h.quantity },
                        { header: "Orders", value: (h) => h.orders },
                        { header: "Amount", value: (h) => h.revenue, format: MONEY, width: 12 },
                      ],
                    }),
                  ]
                : []
            }
          />
        }
    >
      {query.error ? (
        <ErrorText>{extractErrorMessage(query.error)}</ErrorText>
      ) : !report ? (
        <Skeleton className="h-48 rounded-xl" />
      ) : report.dishes.length === 0 ? (
        <EmptyState
          icon={Clock}
          title="Nothing sold in this time"
          description="No paid dish was sent to the kitchen in the days and hours picked."
        />
      ) : (
        <div className="flex flex-col gap-3">
          <HourBars report={report} selected={selected} onSelect={setPicked} />
          <p className="text-xs text-slate-500">
            {report.totals.quantity} plates of {report.totals.dishes} dishes · {rupee(report.totals.revenue)}. Tap an
            hour to see its dishes.
          </p>

          {selected != null && (
            <div className="hidden md:block">
              <HourDetail report={report} dishes={dishes} hour={selected} onClose={() => setPicked(null)} />
            </div>
          )}

          <div className="flex flex-col gap-2 sm:flex-row">
            <SearchInput
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search dishes"
              aria-label="Search dishes"
              className="flex-1"
            />
            <Select
              aria-label="Sort dishes"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as SortBy)}
              className="sm:w-44"
            >
              <option value="plates">Most plates first</option>
              <option value="name">By name</option>
            </Select>
          </div>

          {/* Phone: one card per hour with its dishes. */}
          <ul className="flex flex-col gap-2 md:hidden" data-testid="hour-cards">
            {(selected != null ? [selected] : report.activeHours).map((h) => (
              <li key={h}>
                <HourDetail
                  report={report}
                  dishes={dishes}
                  hour={h}
                  onClose={selected != null ? () => setPicked(null) : undefined}
                />
              </li>
            ))}
          </ul>

          {/* Desktop: dishes down, hours across. */}
          <div className="hidden md:block">
            {dishes.length === 0 ? (
              <p className="py-4 text-center text-sm text-slate-500">No dish matches the search.</p>
            ) : (
              <TableWrap>
                <table className="min-w-max" data-testid="hour-table">
                  <thead>
                    <tr>
                      <th className="sticky left-0 z-10 bg-white">Dish</th>
                      {report.activeHours.map((h) => (
                        <th
                          key={h}
                          className={`text-right whitespace-nowrap ${selected === h ? "bg-orange-50 text-orange-800" : ""}`}
                        >
                          <button type="button" onClick={() => setPicked(selected === h ? null : h)}>
                            {hourLabel(h)}
                          </button>
                        </th>
                      ))}
                      <th className="text-right">Total</th>
                      <th className="text-right">Amount</th>
                    </tr>
                  </thead>
                  <tbody>
                    {dishes.map((d) => (
                      <tr key={d.key}>
                        <td className="sticky left-0 z-10 bg-white">
                          <p className="max-w-[16rem] truncate font-medium text-slate-900">{d.name}</p>
                          <p className="text-xs text-slate-500">
                            {d.category}
                            {d.peakHour != null && <> · busiest {hourLabel(d.peakHour)}</>}
                          </p>
                        </td>
                        {report.activeHours.map((h) => {
                          const n = d.byHour[String(h)] ?? 0;
                          const peak = d.peakHour === h;
                          return (
                            <td
                              key={h}
                              className={`text-right tabular-nums ${
                                peak
                                  ? "bg-orange-100 font-semibold text-orange-900"
                                  : selected === h
                                    ? "bg-orange-50/60"
                                    : n === 0
                                      ? "text-slate-300"
                                      : "text-slate-700"
                              }`}
                            >
                              {n === 0 ? "·" : n}
                            </td>
                          );
                        })}
                        <td className="text-right font-semibold tabular-nums">{d.quantity}</td>
                        <td className="text-right text-slate-600 tabular-nums">{rupee(d.revenue)}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="border-t-2 border-slate-200 font-semibold">
                      <td className="sticky left-0 z-10 bg-white">Total</td>
                      {report.activeHours.map((h) => (
                        <td key={h} className="text-right tabular-nums">
                          {columnTotal(h)}
                        </td>
                      ))}
                      <td className="text-right tabular-nums">{dishes.reduce((s, d) => s + d.quantity, 0)}</td>
                      <td className="text-right tabular-nums">{rupee(dishes.reduce((s, d) => s + d.revenue, 0))}</td>
                    </tr>
                  </tfoot>
                </table>
              </TableWrap>
            )}
          </div>
          <p className="text-xs text-slate-500">The highlighted number is the hour each dish sold most.</p>
        </div>
      )}
    </Section>
  );
}
