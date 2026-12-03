import { ChartColumn, ClipboardList, IndianRupee, Lightbulb, ReceiptText, Undo2 } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";

import MenuEngineering from "../../features/analytics/components/MenuEngineering";
import { api, extractErrorMessage } from "../../shared/api/client";
import { usePageTour, type TourStep } from "../../shared/ui/PageTour";
import { Card, ErrorText, Page, PageHeader, Skeleton, StatCard, TableWrap, Tabs } from "../../shared/ui/ui";

interface SalesData {
  days: number;
  /** Net of refunds. */
  totalRevenue: number;
  grossRevenue?: number;
  totalRefunds?: number;
  refundCount?: number;
  totalOrders: number;
  byDay: { date: string; revenue: number; orders: number; refunds?: number }[];
  byHour: { hour: number; revenue: number; orders: number }[];
  byType: { type: string; revenue: number; orders: number }[];
  topDishes: { name: string; qty: number; revenue: number }[];
}

interface PrepData {
  rows: { name: string; estimate: number; actualAvg: number; samples: number; diff: number }[];
}

const rupee = (n: number) => `₹${n.toFixed(2)}`;
const typeLabel = (t: string) =>
  t === "dine-in" ? "Dine-in" : t === "takeaway" ? "Take away" : t === "delivery" ? "Delivery" : t;

function BarChart({
  data,
  color = "var(--color-orange-500)",
  valueFormat,
}: {
  data: { label: string; value: number }[];
  color?: string;
  valueFormat?: (n: number) => string;
}) {
  const max = Math.max(1, ...data.map((d) => d.value));
  // The bars share the card's width, whatever the number of bars, so the chart never pushes the page sideways. A long
  // series (24 hours, 30 or 90 days) gets thinner bars and a label only every few bars.
  const dense = data.length > 31;
  const labelEvery = data.length > 12 ? Math.ceil(data.length / 8) : 1;
  const format = (n: number) => (valueFormat ? valueFormat(n) : String(n));
  return (
    <div className="min-w-0">
      <div className={`flex items-end ${dense ? "gap-px" : "gap-1"}`} style={{ height: 130 }}>
        {data.map((d, i) => (
          <div key={i} className="flex h-full min-w-0 flex-1 items-end" title={`${d.label}: ${format(d.value)}`}>
            <div
              className="w-full rounded-t-sm transition-opacity hover:opacity-80"
              style={{ height: `${(d.value / max) * 100}%`, minHeight: d.value > 0 ? 2 : 0, background: color }}
            />
          </div>
        ))}
      </div>
      <div className={`mt-1 flex ${dense ? "gap-px" : "gap-1"}`}>
        {data.map((d, i) => (
          <div key={i} className="relative h-4 min-w-0 flex-1">
            {i % labelEvery === 0 && (
              <span className="absolute left-1/2 -translate-x-1/2 whitespace-nowrap text-[10px] text-slate-400 tabular-nums">
                {d.label}
              </span>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

export default function Analytics() {
  const [days, setDays] = useState(14);
  const [params, setParams] = useSearchParams();
  const view = params.get("view") === "menu" ? "menu" : "sales";
  const [sales, setSales] = useState<SalesData | null>(null);
  const [prep, setPrep] = useState<PrepData | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setError(null);
    Promise.all([
      api.get<SalesData>("/analytics/sales", { params: { days } }),
      api.get<PrepData>("/analytics/prep-times"),
    ])
      .then(([s, p]) => {
        setSales(s.data);
        setPrep(p.data);
      })
      .catch((err) => setError(extractErrorMessage(err)));
  }, [days]);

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
        description: "Every chart and figure on this page covers this many days back.",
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
                'Measured from KOT print to "ready". If a dish is consistently off, update its prep time estimate under Food Items.',
            },
          ]
        : []),
    ],
    [view, sales],
  );
  usePageTour(tourSteps);

  return (
    <Page>
      <PageHeader
        title="Analytics"
        description="Sales, peak hours and kitchen speed for the period you pick."
        actions={
          <div data-tour="analytics-period">
            <Tabs
              value={String(days)}
              onChange={(v) => setDays(Number(v))}
              items={[
                { value: "7", label: "7 days" },
                { value: "14", label: "14 days" },
                { value: "30", label: "30 days" },
                { value: "90", label: "90 days" },
              ]}
            />
          </div>
        }
      />

      <div data-tour="analytics-view">
        <Tabs
          value={view}
          onChange={(v) => setParams(v === "menu" ? { view: "menu" } : {}, { replace: true })}
          items={[
            { value: "sales", label: "Sales & kitchen", icon: ChartColumn },
            { value: "menu", label: "Menu engineering", icon: Lightbulb },
          ]}
        />
      </div>

      {view === "menu" ? (
        <MenuEngineering days={days} />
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
              <div className="grid grid-cols-2 gap-3 sm:gap-4 md:grid-cols-3" data-tour="analytics-stats">
                <StatCard
                  label={`Revenue (${sales.days}d)`}
                  value={rupee(sales.totalRevenue)}
                  icon={IndianRupee}
                  tone="green"
                />
                {(sales.totalRefunds ?? 0) > 0 && (
                  <StatCard
                    label={`Refunds (${sales.days}d)`}
                    value={rupee(sales.totalRefunds ?? 0)}
                    icon={Undo2}
                    tone="red"
                  />
                )}
                <StatCard
                  label={`Orders (${sales.days}d)`}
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

              <Card data-tour="analytics-by-day">
                <h2 className="mb-4 text-base font-semibold text-slate-900">Revenue by day</h2>
                <BarChart
                  data={sales.byDay.map((d) => ({ label: d.date.slice(5), value: d.revenue }))}
                  valueFormat={rupee}
                />
              </Card>

              <Card data-tour="analytics-by-hour">
                <h2 className="mb-1 text-base font-semibold text-slate-900">Orders by hour (peak times)</h2>
                <p className="mb-3 text-xs text-slate-500">When orders come in, across the period.</p>
                <BarChart
                  data={sales.byHour.map((h) => ({ label: String(h.hour), value: h.orders }))}
                  color="var(--color-sky-500)"
                />
              </Card>

              <div className="grid gap-6 lg:grid-cols-2" data-tour="analytics-mix">
                <Card>
                  <h2 className="mb-4 text-base font-semibold text-slate-900">Order type mix</h2>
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
                </Card>

                <Card>
                  <h2 className="mb-4 text-base font-semibold text-slate-900">Top dishes</h2>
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
                </Card>
              </div>
            </>
          )}

          <Card data-tour="analytics-prep">
            <h2 className="mb-1 text-base font-semibold text-slate-900">Preparation time — actual vs estimated</h2>
            <p className="mb-3 text-xs text-slate-500">
              Actual is measured from KOT print to "ready". Use it to tune each dish's prep time under Food Items.
            </p>
            {!prep || prep.rows.length === 0 ? (
              <p className="text-sm text-slate-400">
                No measured prep times yet — they appear once items are marked ready in the kitchen.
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
          </Card>
        </>
      )}
    </Page>
  );
}
