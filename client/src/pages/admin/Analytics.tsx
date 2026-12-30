import { ChartColumn, ClipboardList, IndianRupee, Lightbulb, ReceiptText, Undo2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";

import { DetailBarChart, type ChartBar } from "../../features/analytics/components/DetailBarChart";
import { CollapseAllButton, CollapseProvider, Section } from "../../features/analytics/components/Collapsible";
import MenuEngineering from "../../features/analytics/components/MenuEngineering";
import {
  formatDay,
  formatPeriod,
  periodPresets,
  periodProblem,
} from "../../features/analytics/period";
import { can, useAdmin } from "../../lib/adminAuth";
import { todayIst } from "../../lib/istDate";
import { api, extractErrorMessage } from "../../shared/api/client";
import { MONEY, sheet } from "../../shared/export/excel";
import { ExcelButton } from "../../shared/ui/ExcelButton";
import { usePageTour, type TourStep } from "../../shared/ui/PageTour";
import {
  Card,
  ErrorText,
  Input,
  Page,
  PageHeader,
  Skeleton,
  StatCard,
  TableWrap,
  Tabs,
} from "../../shared/ui/ui";

interface SalesData {
  days: number;
  /** The business dates the figures cover, "YYYY-MM-DD". */
  from?: string;
  to?: string;
  /** Net of refunds. */
  totalRevenue: number;
  grossRevenue?: number;
  totalRefunds?: number;
  refundCount?: number;
  totalOrders: number;
  byDay: { date: string; revenue: number; orders: number; refunds?: number; gross?: number }[];
  byHour: { hour: number; revenue: number; orders: number }[];
  byType: { type: string; revenue: number; orders: number }[];
  topDishes: { name: string; qty: number; revenue: number }[];
}

interface PrepData {
  /** Where the clock stops, chosen under Settings → Kitchen tickets. */
  measuredTo?: "ready" | "served";
  /** Where the clock starts: the KOT being generated, or the kitchen starting to cook. */
  measuredFrom?: "kot" | "cooking";
  /** Cooking start was chosen but the Cooking step is off, so the KOT time is used. */
  cookingStepOff?: boolean;
  rows: { name: string; estimate: number; actualAvg: number; samples: number; diff: number }[];
}

const rupee = (n: number) => `₹${n.toFixed(2)}`;
const rupeeIn = (n: number) => `₹${n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

interface DayRow {
  date: string;
  orders: number;
  gross: number;
  refunds: number;
  net: number;
}

const dayRowOf = (d: SalesData["byDay"][number]): DayRow => ({
  date: d.date,
  orders: d.orders,
  gross: d.gross ?? d.revenue + (d.refunds ?? 0),
  refunds: d.refunds ?? 0,
  net: d.revenue,
});

/** The Excel file: every day of the period with a total row, then the order types and top dishes. */
function analyticsSheets(sales: SalesData) {
  const days = sales.byDay.map(dayRowOf);
  const total: DayRow = days.reduce(
    (t, d) => ({
      date: "Total",
      orders: t.orders + d.orders,
      gross: t.gross + d.gross,
      refunds: t.refunds + d.refunds,
      net: t.net + d.net,
    }),
    { date: "Total", orders: 0, gross: 0, refunds: 0, net: 0 },
  );
  const avg = (r: DayRow) => (r.orders ? r.net / r.orders : 0);
  return [
    sheet({
      name: "Day wise",
      columns: [
        { header: "Date", value: (r: DayRow) => r.date, width: 14 },
        { header: "Day", value: (r: DayRow) => (r.date === "Total" ? "" : formatDay(r.date).split(",")[0]), width: 8 },
        { header: "Orders", value: (r: DayRow) => r.orders },
        { header: "Sales", value: (r: DayRow) => r.gross, format: MONEY, width: 14 },
        { header: "Refunds", value: (r: DayRow) => r.refunds, format: MONEY, width: 14 },
        { header: "Net revenue", value: (r: DayRow) => r.net, format: MONEY, width: 14 },
        { header: "Avg order value", value: avg, format: MONEY, width: 16 },
      ],
      rows: [...days, total],
    }),
    sheet({
      name: "Order types",
      columns: [
        { header: "Type", value: (r: SalesData["byType"][number]) => typeLabel(r.type), width: 14 },
        { header: "Orders", value: (r: SalesData["byType"][number]) => r.orders },
        { header: "Revenue", value: (r: SalesData["byType"][number]) => r.revenue, format: MONEY, width: 14 },
      ],
      rows: sales.byType,
    }),
    sheet({
      name: "Top dishes",
      columns: [
        { header: "Dish", value: (r: SalesData["topDishes"][number]) => r.name, width: 28 },
        { header: "Qty", value: (r: SalesData["topDishes"][number]) => r.qty },
        { header: "Revenue", value: (r: SalesData["topDishes"][number]) => r.revenue, format: MONEY, width: 14 },
      ],
      rows: sales.topDishes,
    }),
  ];
}
const typeLabel = (t: string) =>
  t === "dine-in" ? "Dine-in" : t === "takeaway" ? "Take away" : t === "delivery" ? "Delivery" : t;

const percent = (n: number) => `${n.toFixed(1)}%`;
const signedPercent = (n: number) => `${n > 0 ? "+" : ""}${n.toFixed(1)}%`;
const hourName = (h: number) => `${h % 12 || 12} ${h % 24 < 12 ? "AM" : "PM"}`;
const hourRange = (h: number) => `${hourName(h)} – ${hourName((h + 1) % 24)}`;

/** Each day's bar, with the figures behind it and how it compares with the rest of the period. */
function dayBars(sales: SalesData, canOpenOrders: boolean): ChartBar[] {
  const days = sales.byDay;
  const total = days.reduce((sum, d) => sum + d.revenue, 0);
  const average = days.length ? total / days.length : 0;
  const ranked = [...days].sort((a, b) => b.revenue - a.revenue).map((d) => d.date);
  return days.map((d) => {
    const row = dayRowOf(d);
    const rank = ranked.indexOf(d.date) + 1;
    const versus = average > 0 ? ((d.revenue - average) / average) * 100 : null;
    return {
      label: d.date.slice(5),
      value: d.revenue,
      title: formatDay(d.date),
      badge: rank === 1 && d.revenue > 0 && days.length > 1 ? "Best day" : undefined,
      details: [
        { label: "Revenue", value: rupeeIn(row.net) },
        { label: "Orders", value: String(row.orders) },
        { label: "Avg order value", value: row.orders ? rupeeIn(row.net / row.orders) : "—" },
        ...(versus === null
          ? []
          : [{ label: "Vs daily average", value: signedPercent(versus), tone: versus >= 0 ? ("good" as const) : ("bad" as const) }]),
        { label: "Sales before refunds", value: rupeeIn(row.gross) },
        { label: "Refunds", value: rupeeIn(row.refunds), tone: row.refunds > 0 ? ("bad" as const) : undefined },
        { label: "Share of the period", value: total > 0 ? percent((d.revenue / total) * 100) : "—" },
        { label: "Rank", value: `#${rank} of ${days.length} days` },
      ],
      link:
        canOpenOrders && d.orders > 0
          ? { to: `/admin/orders?from=${d.date}&to=${d.date}`, label: "View this day's orders" }
          : undefined,
    };
  });
}

/** Each hour's bar: orders and revenue of that hour over the whole period, and how busy it is against the others. */
function hourBars(sales: SalesData): ChartBar[] {
  const hours = sales.byHour;
  const orders = hours.reduce((sum, h) => sum + h.orders, 0);
  const revenue = hours.reduce((sum, h) => sum + h.revenue, 0);
  const ranked = hours.filter((h) => h.orders > 0).sort((a, b) => b.orders - a.orders).map((h) => h.hour);
  return hours.map((h) => {
    const rank = ranked.indexOf(h.hour) + 1;
    return {
      label: String(h.hour),
      value: h.orders,
      title: hourRange(h.hour),
      badge: rank === 1 ? "Peak hour" : undefined,
      details: [
        { label: "Orders", value: String(h.orders) },
        { label: "Revenue", value: rupeeIn(h.revenue) },
        { label: "Avg order value", value: h.orders ? rupeeIn(h.revenue / h.orders) : "—" },
        { label: "Share of orders", value: orders > 0 ? percent((h.orders / orders) * 100) : "—" },
        { label: "Share of revenue", value: revenue > 0 ? percent((h.revenue / revenue) * 100) : "—" },
        { label: "Busiest hours", value: rank > 0 ? `#${rank} of ${ranked.length} hours` : "No orders" },
      ],
    };
  });
}

/** The folded "Revenue by day" line: the best day of the period. */
function bestDay(sales: SalesData) {
  const best = sales.byDay.reduce<SalesData["byDay"][number] | null>((b, d) => (!b || d.revenue > b.revenue ? d : b), null);
  return best && best.revenue > 0 ? `Best day: ${formatDay(best.date)} · ${rupee(best.revenue)}` : undefined;
}

/** The folded "Orders by hour" line: the hour with the most orders. */
function busiestHour(sales: SalesData) {
  const top = sales.byHour.reduce<SalesData["byHour"][number] | null>((b, h) => (!b || h.orders > b.orders ? h : b), null);
  if (!top || !top.orders) return undefined;
  const label = (h: number) => `${h % 12 || 12} ${h < 12 ? "am" : "pm"}`;
  return `Busiest: ${label(top.hour)} to ${label((top.hour + 1) % 24)} · ${top.orders} orders`;
}

export default function Analytics() {
  const quick = useMemo(() => periodPresets(), []);
  // The last 14 days to begin with; the dates are business dates, both days counted.
  const [from, setFrom] = useState(() => quick[3].from);
  const [to, setTo] = useState(() => quick[3].to);
  const problem = periodProblem(from, to);
  const [params, setParams] = useSearchParams();
  const view = params.get("view") === "menu" ? "menu" : "sales";
  const [sales, setSales] = useState<SalesData | null>(null);
  const [prep, setPrep] = useState<PrepData | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api
      .get<PrepData>("/analytics/prep-times")
      .then((r) => setPrep(r.data))
      .catch((err) => setError(extractErrorMessage(err)));
  }, []);

  useEffect(() => {
    if (problem) return;
    let current = true;
    setError(null);
    api
      .get<SalesData>("/analytics/sales", { params: { from, to } })
      .then((r) => current && setSales(r.data))
      .catch((err) => current && setError(extractErrorMessage(err)));
    return () => {
      current = false;
    };
  }, [from, to, problem]);

  const periodText = formatPeriod(sales?.from ?? from, sales?.to ?? to);
  // The newest day first, so today is at the top of the table.
  const dayRows = useMemo(() => (sales ? [...sales.byDay].reverse() : []), [sales]);
  const { profile } = useAdmin();
  const canOpenOrders = can(profile, "orders");
  const dayChart = useMemo(() => (sales ? dayBars(sales, canOpenOrders) : []), [sales, canOpenOrders]);
  const hourChart = useMemo(() => (sales ? hourBars(sales) : []), [sales]);

  const tourSteps: TourStep[] = useMemo(
    () => [
      {
        target: "analytics-view",
        title: "Sales or menu engineering",
        description: "Switch between day-to-day sales/kitchen figures and the menu engineering breakdown.",
      },
      {
        target: "analytics-period",
        title: "Pick a period",
        description:
          "Pick a quick period such as Today, Last 7 days or This month, or choose your own From and To dates (up to a year). Every figure on this page covers it.",
      },
      ...(view === "sales" && sales
        ? [
            {
              target: "analytics-stats",
              title: "Totals",
              description: "Revenue, order count and average order value for the period.",
            },
            {
              target: "analytics-by-day",
              title: "Revenue by day",
              description: "Spot slow or busy days at a glance.",
            },
            {
              target: "analytics-day-wise",
              title: "Day wise",
              description: "Every day of the period with its orders, sales, refunds and average order, and the totals. Download it as Excel.",
            },
            {
              target: "analytics-by-hour",
              title: "Peak hours",
              description: "When orders actually come in, across the whole period.",
            },
            {
              target: "analytics-mix",
              title: "Order type mix and top dishes",
              description:
                "How dine-in/take-away/delivery split, and your best-selling dishes by quantity and revenue.",
            },
          ]
        : []),
      ...(view === "sales"
        ? [
            {
              target: "analytics-prep",
              title: "Prep time: actual vs. estimated",
              description:
                'Measured from the KOT being generated (or cooking starting) to "ready" (or "served"), as chosen in Settings → Kitchen tickets. If a dish is consistently off, update its prep time estimate under Food Items.',
            },
          ]
        : []),
    ],
    [view, sales],
  );
  usePageTour(tourSteps);

  return (
    <CollapseProvider>
    <Page>
      <PageHeader
        title="Analytics"
        description="Sales, peak hours and kitchen speed for the days you pick."
        actions={
          view === "sales" ? (
            <ExcelButton
              fileName={`analytics-${sales?.from ?? from}-to-${sales?.to ?? to}`}
              disabled={!sales || Boolean(problem)}
              sheets={() => (sales ? analyticsSheets(sales) : [])}
            />
          ) : undefined
        }
      />

      <Card data-tour="analytics-period">
        <div className="flex flex-wrap items-end gap-3">
          <label className="text-sm font-medium text-slate-700">
            From
            <Input
              className="mt-1"
              type="date"
              value={from}
              max={to || todayIst()}
              onChange={(e) => setFrom(e.target.value)}
            />
          </label>
          <label className="text-sm font-medium text-slate-700">
            To
            <Input
              className="mt-1"
              type="date"
              value={to}
              min={from || undefined}
              onChange={(e) => setTo(e.target.value)}
            />
          </label>
        </div>
        <div className="mt-3 flex flex-wrap gap-1.5">
          {quick.map((p) => {
            const active = p.from === from && p.to === to;
            return (
              <button
                key={p.label}
                type="button"
                aria-pressed={active}
                onClick={() => {
                  setFrom(p.from);
                  setTo(p.to);
                }}
                className={`rounded-full border px-3 py-1 text-xs font-medium ${
                  active
                    ? "border-orange-600 bg-orange-600 text-white"
                    : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
                }`}
              >
                {p.label}
              </button>
            );
          })}
        </div>
        <p className={`mt-2 text-xs ${problem ? "text-red-600" : "text-slate-500"}`}>
          {problem ?? `Showing ${periodText}. Days end at your restaurant's day end time.`}
        </p>
      </Card>

      <div data-tour="analytics-view" className="flex flex-wrap items-center justify-between gap-2">
        <Tabs
          value={view}
          onChange={(v) => setParams(v === "menu" ? { view: "menu" } : {}, { replace: true })}
          items={[
            { value: "sales", label: "Sales & kitchen", icon: ChartColumn },
            { value: "menu", label: "Menu engineering", icon: Lightbulb },
          ]}
        />
        <CollapseAllButton />
      </div>

      {view === "menu" ? (
        problem ? null : <MenuEngineering from={from} to={to} />
      ) : (
        <>
          <ErrorText>{error}</ErrorText>

          {!sales && !error && (
            <div className="grid grid-cols-2 gap-3 sm:gap-4 md:grid-cols-3">
              {Array.from({ length: 3 }, (_, i) => (
                <Skeleton key={i} className="h-[104px] rounded-xl" />
              ))}
            </div>
          )}

          {sales && (
            <>
              <Section
                id="sales-totals"
                bare
                title="Totals"
                summary={`${rupee(sales.totalRevenue)} · ${sales.totalOrders} orders`}
                data-tour="analytics-stats"
              >
              <div className="grid grid-cols-2 gap-3 sm:gap-4 md:grid-cols-3">
                <StatCard
                  label="Revenue"
                  hint={periodText}
                  value={rupee(sales.totalRevenue)}
                  icon={IndianRupee}
                  tone="green"
                />
                {(sales.totalRefunds ?? 0) > 0 && (
                  <StatCard
                    label="Refunds"
                    value={rupee(sales.totalRefunds ?? 0)}
                    icon={Undo2}
                    tone="red"
                  />
                )}
                <StatCard
                  label="Orders"
                  value={sales.totalOrders}
                  icon={ClipboardList}
                  tone="orange"
                />
                <StatCard
                  label="Avg order value"
                  value={rupee(sales.totalOrders ? sales.totalRevenue / sales.totalOrders : 0)}
                  icon={ReceiptText}
                  tone="blue"
                />
              </div>
              </Section>

              {sales.byDay.length > 1 && (
                <Section
                  id="sales-by-day"
                  title="Revenue by day"
                  summary={bestDay(sales)}
                  data-tour="analytics-by-day"
                >
                  <DetailBarChart
                    key={`${sales.from}-${sales.to}`}
                    data={dayChart}
                    valueFormat={rupee}
                    ariaLabel="Revenue by day"
                  />
                </Section>
              )}

              <Section
                id="sales-day-wise"
                title="Day wise"
                description="Each day of the period, newest first. Revenue is after refunds."
                summary={`${dayRows.length} day${dayRows.length === 1 ? "" : "s"} · ${rupee(sales.totalRevenue)} after refunds`}
                data-tour="analytics-day-wise"
              >
                <TableWrap>
                  <div className={dayRows.length > 31 ? "max-h-[28rem] overflow-y-auto" : undefined}>
                    <table className="w-full min-w-[30rem] text-sm">
                      <thead>
                        <tr>
                          <th>Date</th>
                          <th className="text-right">Orders</th>
                          <th className="text-right">Sales</th>
                          <th className="text-right">Refunds</th>
                          <th className="text-right">Revenue</th>
                          <th className="text-right">Avg order</th>
                        </tr>
                      </thead>
                      <tbody>
                        {dayRows.map((d) => {
                          const r = dayRowOf(d);
                          return (
                            <tr
                              key={r.date}
                              className={`border-t border-slate-100 ${r.orders === 0 ? "text-slate-400" : ""}`}
                            >
                              <td className="whitespace-nowrap">{formatDay(r.date)}</td>
                              <td className="text-right tabular-nums">{r.orders}</td>
                              <td className="text-right tabular-nums">{rupeeIn(r.gross)}</td>
                              <td className="text-right tabular-nums">{r.refunds ? rupeeIn(r.refunds) : "-"}</td>
                              <td className="text-right font-medium tabular-nums">{rupeeIn(r.net)}</td>
                              <td className="text-right tabular-nums">
                                {r.orders ? rupeeIn(r.net / r.orders) : "-"}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                      <tfoot>
                        <tr className="border-t-2 border-slate-200 font-semibold text-slate-900">
                          <td>Total</td>
                          <td className="text-right tabular-nums">{sales.totalOrders}</td>
                          <td className="text-right tabular-nums">
                            {rupeeIn(sales.grossRevenue ?? sales.totalRevenue)}
                          </td>
                          <td className="text-right tabular-nums">
                            {(sales.totalRefunds ?? 0) ? rupeeIn(sales.totalRefunds ?? 0) : "-"}
                          </td>
                          <td className="text-right tabular-nums">{rupeeIn(sales.totalRevenue)}</td>
                          <td className="text-right tabular-nums">
                            {sales.totalOrders ? rupeeIn(sales.totalRevenue / sales.totalOrders) : "-"}
                          </td>
                        </tr>
                      </tfoot>
                    </table>
                  </div>
                </TableWrap>
              </Section>

              <Section
                id="sales-by-hour"
                title="Orders by hour (peak times)"
                description="When orders come in, across the period."
                summary={busiestHour(sales)}
                data-tour="analytics-by-hour"
              >
                <DetailBarChart
                  key={`${sales.from}-${sales.to}`}
                  data={hourChart}
                  color="var(--color-sky-500)"
                  ariaLabel="Orders by hour"
                />
              </Section>

              <div className="grid gap-6 lg:grid-cols-2" data-tour="analytics-mix">
                <Section
                  id="sales-order-types"
                  title="Order type mix"
                  summary={sales.byType
                    .map((t) => `${typeLabel(t.type)} ${sales.totalOrders ? Math.round((t.orders / sales.totalOrders) * 100) : 0}%`)
                    .join(" · ")}
                >
                  {sales.byType.length === 0 ? (
                    <p className="text-sm text-slate-400">No data yet.</p>
                  ) : (
                    <div className="flex flex-col gap-2">
                      {sales.byType.map((t) => {
                        const pct = sales.totalOrders ? Math.round((t.orders / sales.totalOrders) * 100) : 0;
                        return (
                          <div key={t.type}>
                            <div className="mb-0.5 flex justify-between text-sm">
                              <span className="text-slate-700">{typeLabel(t.type)}</span>
                              <span className="text-slate-500">
                                {t.orders} · {rupee(t.revenue)} ({pct}%)
                              </span>
                            </div>
                            <div className="h-2 w-full rounded-full bg-slate-100">
                              <div className="h-2 rounded-full bg-orange-500" style={{ width: `${pct}%` }} />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </Section>

                <Section
                  id="sales-top-dishes"
                  title="Top dishes"
                  summary={sales.topDishes[0] ? `Most sold: ${sales.topDishes[0].name} (${sales.topDishes[0].qty})` : undefined}
                >
                  {sales.topDishes.length === 0 ? (
                    <p className="text-sm text-slate-400">No data yet.</p>
                  ) : (
                    <table className="w-full text-sm">
                      <thead>
                        <tr>
                          <th>Dish</th>
                          <th className="text-right">Qty</th>
                          <th className="text-right">Revenue</th>
                        </tr>
                      </thead>
                      <tbody>
                        {sales.topDishes.map((d) => (
                          <tr key={d.name} className="border-t border-slate-100">
                            <td>{d.name}</td>
                            <td className="text-right tabular-nums">{d.qty}</td>
                            <td className="text-right tabular-nums">{rupee(d.revenue)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </Section>
              </div>
            </>
          )}

          <Section
            id="sales-prep"
            title="Preparation time — actual vs estimated"
            summary={prep && prep.rows.length ? `${prep.rows.length} dish${prep.rows.length === 1 ? "" : "es"} measured` : undefined}
            data-tour="analytics-prep"
          >
            <p className="mb-3 text-xs text-slate-500">
              Actual is measured from when {prep?.measuredFrom === "cooking" ? "cooking is started" : "the KOT is generated"} to
              when{" "}
              {prep?.measuredTo === "served"
                ? 'the dish is marked "served"'
                : 'the kitchen marks the dish "ready", or serves it when there is no Ready step'}
              . {prep?.cookingStepOff && "The Cooking step is off, so the KOT time is used as the start. "}
              Change this under Settings → Kitchen tickets. Use it to tune each dish's prep time under Food Items.
            </p>
            {!prep || prep.rows.length === 0 ? (
              <p className="text-sm text-slate-400">
                No measured prep times yet — they appear once dishes are{" "}
                {prep?.measuredFrom === "cooking" ? "started in the kitchen and then " : ""}
                {prep?.measuredTo === "served"
                  ? "marked served."
                  : "marked ready by the kitchen (or served, when there is no Ready step)."}
              </p>
            ) : (
              <TableWrap>
                <table className="w-full min-w-[30rem] text-sm">
                  <thead>
                    <tr>
                      <th>Dish</th>
                      <th className="text-right">Estimate</th>
                      <th className="text-right">Actual avg</th>
                      <th className="text-right">Difference</th>
                      <th className="text-right">Samples</th>
                    </tr>
                  </thead>
                  <tbody>
                    {prep.rows.map((r) => (
                      <tr key={r.name} className="border-t border-slate-100">
                        <td>{r.name}</td>
                        <td className="text-right tabular-nums">{r.estimate}m</td>
                        <td className="text-right tabular-nums">{r.actualAvg}m</td>
                        <td
                          className={`py-1.5 text-right tabular-nums font-medium ${r.diff > 0 ? "text-red-600" : "text-green-600"}`}
                        >
                          {r.diff > 0 ? "+" : ""}
                          {r.diff}m
                        </td>
                        <td className="text-right tabular-nums text-slate-400">{r.samples}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableWrap>
            )}
          </Section>
        </>
      )}
    </Page>
    </CollapseProvider>
  );
}
