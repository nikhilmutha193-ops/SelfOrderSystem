import { BookOpen, CircleHelp, Lightbulb, Puzzle, Star, ThumbsDown, Wrench, type LucideIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import type { DishClass, DishInsight, HourRange, MenuEngineeringReport } from "../../../lib/types";
import { extractErrorMessage } from "../../../shared/api/client";
import { MONEY, PERCENT, sheet } from "../../../shared/export/excel";
import { ExcelButton } from "../../../shared/ui/ExcelButton";
import {
  Alert,
  Badge,
  Card,
  EmptyState,
  ErrorText,
  Skeleton,
  TableWrap,
  type BadgeTone,
} from "../../../shared/ui/ui";
import { hourRangeText } from "../hours";
import { formatPeriod } from "../period";
import { useMenuEngineering } from "../queries";
import { Section } from "./Collapsible";
import { CustomizationOptions } from "./CustomizationOptions";
import { DishesByHour } from "./DishesByHour";
import { HourFilter } from "./HourFilter";

const CLASS_INFO: Record<DishClass, { label: string; icon: LucideIcon; tone: BadgeTone; advice: string }> = {
  star: {
    label: "Stars",
    icon: Star,
    tone: "green",
    advice: "Popular and profitable. Keep the recipe and price steady and give them the best spot on the menu.",
  },
  workhorse: {
    label: "Workhorses",
    icon: Wrench,
    tone: "amber",
    advice: "Sell well but earn little per plate. Try a small price rise, a smaller portion or cheaper ingredients.",
  },
  puzzle: {
    label: "Puzzles",
    icon: Puzzle,
    tone: "blue",
    advice: "Earn well but don't sell. Rename, photograph, move higher on the menu, or have staff recommend them.",
  },
  dog: {
    label: "Dogs",
    icon: ThumbsDown,
    tone: "red",
    advice: "Low sales and low margin. Rework them or take them off the menu to simplify the kitchen.",
  },
  unknown: {
    label: "Needs a recipe",
    icon: CircleHelp,
    tone: "gray",
    advice: "Add a recipe under Inventory so the cost per plate is known.",
  },
};

const ORDER: DishClass[] = ["star", "workhorse", "puzzle", "dog"];

/** The longer explanation of each group, for "What do the groups mean?". */
const CLASS_GUIDE: Record<Exclude<DishClass, "unknown">, { rule: string; meaning: string; actions: string[] }> = {
  star: {
    rule: "Popular and above the average profit per plate",
    meaning: "Guests order them often and each plate earns well. These are the dishes the menu lives on.",
    actions: [
      "Keep the recipe, the portion and the quality exactly the same.",
      "Put them where eyes go first: the top of a category, the landing page, a photo.",
      "Raise the price only a little at a time; guests already like them.",
    ],
  },
  workhorse: {
    rule: "Popular but below the average profit per plate",
    meaning: "Guests love them, but each plate earns less than your average dish.",
    actions: [
      "Try a small price rise; popular dishes usually keep selling.",
      "Look at the recipe cost: a slightly smaller portion or a cheaper ingredient that guests won't notice.",
      "Pair them with a high-profit side or drink (Goes well with), or a paid add-on.",
    ],
  },
  puzzle: {
    rule: "Not popular but above the average profit per plate",
    meaning: "Each plate earns well, but few guests order them.",
    actions: [
      "Make them easier to find: move them higher, add a photo and a better description.",
      "Have staff recommend them, or show them as today's special.",
      "If the price puts guests off, try a lower one and watch the plates.",
    ],
  },
  dog: {
    rule: "Not popular and below the average profit per plate",
    meaning: "Few guests order them and each plate earns little.",
    actions: [
      "Rework the recipe and price, or take them off the menu.",
      "Fewer dishes means a faster kitchen and less wasted stock.",
      "Keep one only for a reason: a guest favourite, or something other dishes need.",
    ],
  },
};
const rupee = (n: number) => `₹${n.toFixed(2)}`;
const rupee0 = (n: number) => `₹${Math.round(n).toLocaleString("en-IN")}`;

function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(640);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.max(280, entry.contentRect.width)));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return { ref, width };
}

function niceMax(value: number) {
  if (value <= 0) return 1;
  const exp = Math.pow(10, Math.floor(Math.log10(value)));
  const n = value / exp;
  const step = n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10;
  return step * exp;
}

function ticks(max: number, count = 4) {
  return Array.from({ length: count + 1 }, (_, i) => (max / count) * i);
}

function QuadrantChart({ report }: { report: MenuEngineeringReport }) {
  const { ref, width } = useWidth();
  const [hover, setHover] = useState<DishInsight | null>(null);
  const points = report.dishes.filter((d) => d.margin != null);
  const height = width < 520 ? 300 : 360;
  const pad = { top: 20, right: 20, bottom: 44, left: 56 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;

  const xMax = niceMax(Math.max(1, ...points.map((d) => d.quantity)) * 1.1);
  const margins = points.map((d) => d.margin!);
  const yMax = niceMax(Math.max(1, ...margins) * 1.1);
  const yMin = Math.min(0, ...margins) < 0 ? -niceMax(-Math.min(...margins) * 1.1) : 0;
  const x = (v: number) => pad.left + (v / xMax) * plotW;
  const y = (v: number) => pad.top + plotH - ((v - yMin) / (yMax - yMin)) * plotH;

  const popularQty = (report.thresholds.popularityMixPercent / 100) * report.totals.quantity;
  const avgMargin = report.thresholds.avgMargin;
  const labelled = new Set(
    [...points]
      .sort((a, b) => b.quantity - a.quantity)
      .slice(0, width < 520 ? 3 : 6)
      .map((d) => d.foodItemId)
  );

  if (points.length === 0) {
    return (
      <EmptyState
        icon={CircleHelp}
        title="No recipes yet"
        description="Add recipes under Inventory so each dish's cost per plate is known, then the chart fills in."
      />
    );
  }

  const quadrantLabel = (text: string, qx: number, qy: number, anchor: "start" | "end") => (
    <text
      x={qx}
      y={qy}
      textAnchor={anchor}
      className="fill-slate-400 text-[11px] font-semibold tracking-wide uppercase"
    >
      {text}
    </text>
  );
  const splitX = x(Math.min(popularQty, xMax));
  const splitY = avgMargin == null ? null : y(avgMargin);

  return (
    <div ref={ref} className="relative w-full">
      <svg
        width={width}
        height={height}
        role="img"
        aria-label={`Popularity versus profit per plate for ${points.length} dishes. The table below lists every value.`}
        className="block overflow-visible"
      >
        {ticks(yMax - yMin).map((t) => {
          const v = yMin + t;
          return (
            <g key={`y${t}`}>
              <line x1={pad.left} x2={pad.left + plotW} y1={y(v)} y2={y(v)} className="stroke-slate-100" />
              <text
                x={pad.left - 8}
                y={y(v)}
                dy="0.32em"
                textAnchor="end"
                className="fill-slate-400 text-[11px] tabular-nums"
              >
                {rupee0(v)}
              </text>
            </g>
          );
        })}
        {ticks(xMax).map((t) => (
          <text
            key={`x${t}`}
            x={x(t)}
            y={pad.top + plotH + 18}
            textAnchor="middle"
            className="fill-slate-400 text-[11px] tabular-nums"
          >
            {Math.round(t)}
          </text>
        ))}
        <line x1={pad.left} x2={pad.left + plotW} y1={y(yMin)} y2={y(yMin)} className="stroke-slate-300" />
        <text
          x={pad.left + plotW / 2}
          y={height - 6}
          textAnchor="middle"
          className="fill-slate-500 text-[11px] font-medium"
        >
          Plates sold →
        </text>
        <text
          transform={`translate(12 ${pad.top + plotH / 2}) rotate(-90)`}
          textAnchor="middle"
          className="fill-slate-500 text-[11px] font-medium"
        >
          Profit per plate →
        </text>

        <line
          x1={splitX}
          x2={splitX}
          y1={pad.top}
          y2={pad.top + plotH}
          strokeDasharray="4 4"
          className="stroke-slate-400"
        />
        {splitY != null && (
          <line
            x1={pad.left}
            x2={pad.left + plotW}
            y1={splitY}
            y2={splitY}
            strokeDasharray="4 4"
            className="stroke-slate-400"
          />
        )}
        {quadrantLabel("Puzzles", pad.left + 8, pad.top + 14, "start")}
        {quadrantLabel("Stars", pad.left + plotW - 8, pad.top + 14, "end")}
        {quadrantLabel("Dogs", pad.left + 8, pad.top + plotH - 8, "start")}
        {quadrantLabel("Workhorses", pad.left + plotW - 8, pad.top + plotH - 8, "end")}

        {points.map((d) => {
          const cx = x(d.quantity);
          const cy = y(d.margin!);
          const active = hover?.foodItemId === d.foodItemId;
          return (
            <g key={d.foodItemId}>
              <circle cx={cx} cy={cy} r={active ? 8 : 6} className="fill-orange-600 stroke-white" strokeWidth={2} />
              {labelled.has(d.foodItemId) && (
                <text
                  x={cx + 10}
                  y={cy}
                  dy="0.32em"
                  className="pointer-events-none fill-slate-700 text-[11px] font-medium"
                  style={{
                    paintOrder: "stroke",
                    stroke: "var(--color-white)",
                    strokeWidth: 3,
                  }}
                >
                  {d.name.length > 16 ? `${d.name.slice(0, 15)}…` : d.name}
                </text>
              )}
              <circle
                cx={cx}
                cy={cy}
                r={14}
                fill="transparent"
                tabIndex={0}
                role="button"
                aria-label={`${d.name}: ${d.quantity} sold, ${rupee(d.margin!)} profit per plate, ${CLASS_INFO[d.class].label}`}
                onPointerEnter={() => setHover(d)}
                onPointerLeave={() => setHover((h) => (h?.foodItemId === d.foodItemId ? null : h))}
                onFocus={() => setHover(d)}
                onBlur={() => setHover(null)}
                onClick={() => setHover(d)}
                className="cursor-pointer outline-none"
              />
            </g>
          );
        })}
      </svg>
      {hover && (
        <div
          className="pointer-events-none absolute z-10 w-52 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs shadow-raised"
          style={{
            left: Math.min(Math.max(x(hover.quantity) - 104, 0), width - 208),
            top: Math.max(y(hover.margin!) - 96, 0),
          }}
        >
          <p className="font-semibold text-slate-900">{hover.name}</p>
          <p className="mt-0.5 text-slate-600">
            {hover.quantity} sold · {hover.mixPercent}% of plates
          </p>
          <p className="text-slate-600">
            {rupee(hover.margin!)} profit per plate ({hover.marginPercent}%)
          </p>
          <p className="mt-1 font-medium text-slate-800">{CLASS_INFO[hover.class].label}</p>
        </div>
      )}
      <p className="mt-2 text-xs text-slate-500">
        Dashed lines: popular from {Math.ceil(popularQty)} plates (70% of an equal share)
        {avgMargin != null && <> · average profit per plate {rupee(avgMargin)}</>}.
      </p>
    </div>
  );
}

export default function MenuEngineering({ from, to }: { from: string; to: string }) {
  const [hours, setHours] = useState<HourRange | null>(null);
  return (
    <div className="flex flex-col gap-4">
      <HourFilter value={hours} onChange={setHours} />
      <Classification from={from} to={to} hours={hours} />
      <CustomizationOptions from={from} to={to} hours={hours} />
      <DishesByHour from={from} to={to} hours={hours} />
    </div>
  );
}

function Classification({ from, to, hours }: { from: string; to: string; hours: HourRange | null }) {
  const query = useMenuEngineering(from, to, hours);
  const report = query.data;

  if (query.error) return <ErrorText>{extractErrorMessage(query.error)}</ErrorText>;
  if (!report) {
    return (
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {Array.from({ length: 4 }, (_, i) => (
          <Skeleton key={i} className="h-36 rounded-xl" />
        ))}
      </div>
    );
  }

  const byClass = (cls: DishClass) => report.dishes.filter((d) => d.class === cls);

  return (
    <div className="flex flex-col gap-4">
      {report.totals.dishesWithoutRecipe > 0 && (
        <Alert
          tone="info"
          title={`${report.totals.dishesWithoutRecipe} dish${report.totals.dishesWithoutRecipe === 1 ? "" : "es"} can't be classified yet`}
        >
          They have no recipe and no cost of their own, so their cost per plate is unknown. Add a recipe, or type the dish's own cost, under Inventory → Recipes.
        </Alert>
      )}

      <Section
        id="me-groups"
        bare
        title="Dish groups"
        summary={ORDER.map((cls) => `${report.counts[cls]} ${CLASS_INFO[cls].label}`).join(" · ")}
      >
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {ORDER.map((cls) => {
          const info = CLASS_INFO[cls];
          const Icon = info.icon;
          const dishes = byClass(cls);
          return (
            <Card key={cls} padding="sm" className="flex flex-col gap-2 sm:p-4">
              <div className="flex items-center justify-between gap-2">
                <Badge tone={info.tone}>
                  <Icon size={12} aria-hidden="true" />
                  {info.label}
                </Badge>
                <span className="text-2xl font-bold text-slate-900 tabular-nums">{dishes.length}</span>
              </div>
              <p className="text-xs leading-relaxed text-slate-600">{info.advice}</p>
              {dishes.length > 0 && (
                <p
                  className="mt-auto truncate text-xs font-medium text-slate-800"
                  title={dishes.map((d) => d.name).join(", ")}
                >
                  {dishes
                    .slice(0, 3)
                    .map((d) => d.name)
                    .join(", ")}
                  {dishes.length > 3 ? ` +${dishes.length - 3}` : ""}
                </p>
              )}
            </Card>
          );
        })}
      </div>
      </Section>

      <ClassGuide report={report} />

      <Section
        id="me-chart"
          icon={Lightbulb}
          title="Popularity vs profit"
          summary="Each dot is a dish: plates sold across, profit per plate up"
          description={`Each dot is a dish, from paid bills of the ${report.days === 1 ? "day" : `${report.days} days`} you picked (${formatPeriod(report.from ?? from, report.to ?? to)}${report.hours ? `, ${hourRangeText(report.hours)}` : ""}). Profit per plate is the average selling price minus recipe cost.`}
      >
        <QuadrantChart report={report} />
      </Section>

      <Section
        id="me-dishes"
          title="Every dish"
          description="Sorted by plates sold. Bill-level discounts aren't split across dishes."
          summary={`${report.dishes.length} dish${report.dishes.length === 1 ? "" : "es"} · ${report.totals.quantity} plates sold`}
          actions={
            <ExcelButton
              fileName={`menu-engineering-${report.from ?? from}-to-${report.to ?? to}${report.hours ? `-${report.hours.fromHour}h-${report.hours.toHour}h` : ""}`}
              disabled={report.dishes.length === 0}
              sheets={() => [
                sheet({
                  name: "Menu engineering",
                  rows: report.dishes,
                  columns: [
                    { header: "Dish", value: (d) => d.name, width: 28 },
                    { header: "Category", value: (d) => d.category, width: 18 },
                    {
                      header: "Class",
                      value: (d) => CLASS_INFO[d.class].label,
                    },
                    { header: "Plates", value: (d) => d.quantity },
                    {
                      header: "Menu mix",
                      value: (d) => d.mixPercent / 100,
                      format: PERCENT,
                    },
                    {
                      header: "Revenue",
                      value: (d) => d.revenue,
                      format: MONEY,
                      width: 12,
                    },
                    {
                      header: "Avg price",
                      value: (d) => d.avgPrice,
                      format: MONEY,
                    },
                    {
                      header: "Cost / plate",
                      value: (d) => d.cost,
                      format: MONEY,
                      width: 12,
                    },
                    {
                      header: "Profit / plate",
                      value: (d) => d.margin,
                      format: MONEY,
                      width: 13,
                    },
                    {
                      header: "Margin",
                      value: (d) => (d.marginPercent == null ? null : d.marginPercent / 100),
                      format: PERCENT,
                    },
                    {
                      header: "Total profit",
                      value: (d) => d.totalMargin,
                      format: MONEY,
                      width: 12,
                    },
                  ],
                }),
              ]}
            />
          }
      >
        {report.dishes.length === 0 ? (
          <EmptyState icon={CircleHelp} title="No dishes" description="Add dishes to your menu to see them here." />
        ) : (
          <>
            <ul className="-mx-4 divide-y divide-slate-100 border-t border-slate-100 md:hidden">
              {report.dishes.map((d) => {
                const info = CLASS_INFO[d.class];
                return (
                  <li key={d.foodItemId} className="flex items-center gap-3 px-4 py-3">
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium text-slate-900">{d.name}</p>
                      <p className="text-xs text-slate-500">
                        {d.quantity} sold · {d.margin == null ? "no recipe" : `${rupee(d.margin)} per plate`}
                      </p>
                    </div>
                    <div className="flex shrink-0 flex-col items-end gap-1 text-right">
                      <Badge tone={info.tone}>{info.label}</Badge>
                      <span className="max-w-40 text-xs text-slate-500">{whyText(d, report)}</span>
                    </div>
                  </li>
                );
              })}
            </ul>
            <div className="hidden md:block">
              <TableWrap>
                <table className="min-w-[56rem]">
                  <thead>
                    <tr>
                      <th>Dish</th>
                      <th className="text-right">Sold</th>
                      <th className="text-right">Share</th>
                      <th className="text-right">Avg price</th>
                      <th className="text-right">Cost</th>
                      <th className="text-right">Profit / plate</th>
                      <th className="text-right">Total profit</th>
                      <th>Group</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.dishes.map((d) => {
                      const info = CLASS_INFO[d.class];
                      return (
                        <tr key={d.foodItemId}>
                          <td>
                            <p className="font-medium text-slate-900">{d.name}</p>
                            <p className="text-xs text-slate-500">
                              {d.category}
                              {!d.isActive && " · hidden"}
                            </p>
                          </td>
                          <td className="text-right tabular-nums">{d.quantity}</td>
                          <td className="text-right text-slate-600 tabular-nums">{d.mixPercent}%</td>
                          <td className="text-right tabular-nums">{rupee(d.avgPrice)}</td>
                          <td className="text-right text-slate-600 tabular-nums">
                            {d.cost == null ? "—" : rupee(d.cost)}
                          </td>
                          <td className="text-right font-medium tabular-nums">
                            {d.margin == null ? "—" : rupee(d.margin)}
                            {d.marginPercent != null && (
                              <span className="block text-xs font-normal text-slate-500">{d.marginPercent}%</span>
                            )}
                          </td>
                          <td className="text-right tabular-nums">
                            {d.totalMargin == null ? "—" : rupee0(d.totalMargin)}
                          </td>
                          <td>
                            <Badge tone={info.tone}>{info.label}</Badge>
                            <p className="mt-1 text-xs text-slate-500">{whyText(d, report)}</p>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </TableWrap>
            </div>
          </>
        )}
      </Section>
    </div>
  );
}

/** Why a dish is in its group: its share of the plates against the line, its profit against the average. */
function whyText(d: DishInsight, report: MenuEngineeringReport) {
  if (d.class === "unknown") return "Cost per plate not known";
  const line = report.thresholds.popularityMixPercent;
  const avg = report.thresholds.avgMargin;
  const popular = d.popular ? `Popular (${d.mixPercent}% ≥ ${line}%)` : `Not popular (${d.mixPercent}% < ${line}%)`;
  const diff = avg == null || d.margin == null ? null : Math.round(d.margin - avg);
  const profit =
    diff == null ? "" : diff >= 0 ? ` · ₹${diff} above average profit` : ` · ₹${Math.abs(diff)} below average profit`;
  return popular + profit;
}

/**
 * "What do the groups mean?": how a dish is put in a group, with the period's own lines (popular from X% of the
 * plates, profitable from ₹Y a plate), and what each group means and what to do about it.
 */
function ClassGuide({ report }: { report: MenuEngineeringReport }) {
  const n = report.dishes.length;
  const line = report.thresholds.popularityMixPercent;
  const avg = report.thresholds.avgMargin;
  const equal = n > 0 ? Math.round((100 / n) * 100) / 100 : 0;
  return (
    <Section
      id="me-guide"
      icon={BookOpen}
      title="What do Stars, Workhorses, Puzzles and Dogs mean?"
      summary={`Popular from ${line}% of the plates${avg != null ? ` · profitable from ₹${avg.toFixed(2)} a plate` : ""}`}
      data-testid="class-guide"
    >
        <div className="flex flex-col gap-4 text-sm text-slate-700">
          <p>
            Every dish is sorted by two questions, using the paid bills of the period you picked (this is the classic
            menu engineering method of Kasavana and Smith):
          </p>
          <div className="grid gap-3 md:grid-cols-2">
            <div className="rounded-lg bg-slate-50 p-3">
              <p className="font-semibold text-slate-900">1. Is it popular?</p>
              <p className="mt-1 text-xs leading-relaxed text-slate-600">
                A dish is <strong>popular</strong> when its share of all plates sold is at least 70% of an equal share.
                {n > 0 ? (
                  <>
                    {" "}
                    With {n} dishes an equal share is {equal}%, so the line is <strong>{line}% of the plates</strong>.
                  </>
                ) : null}
              </p>
            </div>
            <div className="rounded-lg bg-slate-50 p-3">
              <p className="font-semibold text-slate-900">2. Is it profitable?</p>
              <p className="mt-1 text-xs leading-relaxed text-slate-600">
                Profit per plate is the average price it sold for minus its cost per plate (its recipe, or the cost you
                typed). A dish is <strong>profitable</strong> when that is at least the average over all plates sold
                {avg != null ? (
                  <>
                    : <strong>₹{avg.toFixed(2)} a plate</strong> in this period
                  </>
                ) : null}
                .
              </p>
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            {ORDER.map((cls) => {
              const info = CLASS_INFO[cls];
              const guide = CLASS_GUIDE[cls as Exclude<DishClass, "unknown">];
              const Icon = info.icon;
              return (
                <div key={cls} className="rounded-lg border border-slate-200 p-3">
                  <div className="flex items-center gap-2">
                    <Badge tone={info.tone}>
                      <Icon size={12} aria-hidden="true" />
                      {info.label}
                    </Badge>
                    <span className="text-xs text-slate-500">{report.counts[cls]} in this period</span>
                  </div>
                  <p className="mt-2 text-xs font-semibold text-slate-800">{guide.rule}</p>
                  <p className="mt-1 text-xs leading-relaxed text-slate-600">{guide.meaning}</p>
                  <ul className="mt-2 list-disc space-y-1 pl-4 text-xs leading-relaxed text-slate-600">
                    {guide.actions.map((a) => (
                      <li key={a}>{a}</li>
                    ))}
                  </ul>
                </div>
              );
            })}
          </div>
          <p className="text-xs leading-relaxed text-slate-500">
            <strong>Needs a recipe</strong>: a dish with no recipe and no cost of its own can't be judged on profit, so it
            has no group until one is added under Inventory → Recipes. The lines move with the period and the time of day
            you pick, so a dish can be a Star at lunch and a Puzzle at dinner. Bill discounts are not shared out over the
            dishes.
          </p>
        </div>
    </Section>
  );
}
