import { ChevronDown, ChevronUp, SlidersHorizontal } from "lucide-react";
import { useMemo, useState } from "react";

import type { HourRange, OptionInsight } from "../../../lib/types";
import { extractErrorMessage } from "../../../shared/api/client";
import { MONEY, PERCENT, sheet } from "../../../shared/export/excel";
import { ExcelButton } from "../../../shared/ui/ExcelButton";
import { Badge, EmptyState, ErrorText, SearchInput, Select, Skeleton, TableWrap } from "../../../shared/ui/ui";
import { hourRangeText } from "../hours";
import { formatPeriod } from "../period";
import { useCustomizationOptions } from "../queries";
import { Section } from "./Collapsible";

const rupee = (n: number) => `₹${n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const plates = (n: number) => `${n} plate${n === 1 ? "" : "s"}`;
const price = (n: number) => (n > 0 ? `+${rupee(n)}` : n < 0 ? `−${rupee(-n)}` : "Free");
const NO_OPTIONS: OptionInsight[] = [];

type SortBy = "plates" | "extra" | "share" | "name";

const optionName = (o: { group: string; label: string }) => (o.group ? `${o.group}: ${o.label}` : o.label);

function matches(option: OptionInsight, search: string) {
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  const text = `${option.group} ${option.label} ${option.dishes.map((d) => d.name).join(" ")}`.toLowerCase();
  return words.every((w) => text.includes(w));
}

/** A thin bar for the share of the dish's plates that took the option. */
function ShareBar({ percent }: { percent: number }) {
  return (
    <span className="block h-1.5 w-full overflow-hidden rounded-full bg-slate-100" aria-hidden="true">
      <span className="block h-full rounded-full bg-orange-500" style={{ width: `${Math.min(100, percent)}%` }} />
    </span>
  );
}

function DishList({ option }: { option: OptionInsight }) {
  return (
    <ul className="flex flex-col gap-1.5">
      {option.dishes.map((d) => (
        <li key={d.key} className="text-xs text-slate-600">
          <div className="flex items-baseline justify-between gap-2">
            <span className="min-w-0 truncate font-medium text-slate-800">{d.name}</span>
            <span className="shrink-0 tabular-nums">
              {d.plates} of {d.dishPlates} · {d.sharePercent}%{d.extra ? ` · ${rupee(d.extra)}` : ""}
            </span>
          </div>
          <ShareBar percent={d.sharePercent} />
        </li>
      ))}
    </ul>
  );
}

/**
 * Analytics → Menu engineering → Customization options: which options (Size: Large, Add-ons: Extra cheese...) were
 * picked, how often, what they added to the bills, and with which dishes. Follows the period and the time of day.
 */
export function CustomizationOptions({ from, to, hours }: { from: string; to: string; hours: HourRange | null }) {
  const query = useCustomizationOptions(from, to, hours);
  const report = query.data;
  const [search, setSearch] = useState("");
  const [dish, setDish] = useState("");
  const [sortBy, setSortBy] = useState<SortBy>("plates");
  const [open, setOpen] = useState<string | null>(null);

  const all = report?.options ?? NO_OPTIONS;
  const dishNames = useMemo(
    () => [...new Map(all.flatMap((o) => o.dishes.map((d) => [d.key, d.name] as const))).entries()].sort((a, b) => a[1].localeCompare(b[1])),
    [all]
  );
  const options = useMemo(() => {
    const list = all.filter((o) => matches(o, search) && (!dish || o.dishes.some((d) => d.key === dish)));
    const by: Record<SortBy, (a: OptionInsight, b: OptionInsight) => number> = {
      plates: (a, b) => b.plates - a.plates,
      extra: (a, b) => b.extra - a.extra,
      share: (a, b) => b.sharePercent - a.sharePercent,
      name: () => 0,
    };
    return [...list].sort((a, b) => by[sortBy](a, b) || optionName(a).localeCompare(optionName(b)));
  }, [all, search, dish, sortBy]);

  const period = report ? `${formatPeriod(report.from ?? from, report.to ?? to)}${report.hours ? `, ${hourRangeText(report.hours)}` : ""}` : "";

  return (
    <Section
      id="me-options"
      data-testid="customization-options"
        summary={
          report
            ? report.options.length
              ? `${report.totals.options} option${report.totals.options === 1 ? "" : "s"} picked ${report.totals.plates} times · ${rupee(report.totals.extra)} extra`
              : "No options picked in this time"
            : undefined
        }
        icon={SlidersHorizontal}
        title="Customization options"
        description={`The options picked on dishes (size, add-ons, extras...) on paid bills${period ? ` of ${period}` : ""}. Their extra price is already part of each dish's sales above.`}
        actions={
          report && (
            <ExcelButton
              fileName={`customization-options-${report.from ?? from}-to-${report.to ?? to}${report.hours ? `-${report.hours.fromHour}h-${report.hours.toHour}h` : ""}`}
              disabled={report.options.length === 0 && report.neverPicked.length === 0}
              sheets={() => [
                sheet({
                  name: "Options",
                  rows: options,
                  columns: [
                    { header: "Group", value: (o) => o.group, width: 16 },
                    { header: "Option", value: (o) => o.label, width: 22 },
                    { header: "Extra price", value: (o) => o.priceDelta, format: MONEY },
                    { header: "Times picked (plates)", value: (o) => o.plates, width: 12 },
                    { header: "Bills", value: (o) => o.orders },
                    { header: "Share of those dishes", value: (o) => o.sharePercent / 100, format: PERCENT, width: 12 },
                    { header: "Extra earned", value: (o) => o.extra, format: MONEY, width: 12 },
                    { header: "Dishes", value: (o) => o.dishes.map((d) => `${d.name} (${d.plates})`).join(", "), width: 40 },
                  ],
                }),
                sheet({
                  name: "By dish",
                  rows: options.flatMap((o) => o.dishes.map((d) => ({ o, d }))),
                  columns: [
                    { header: "Group", value: (r) => r.o.group, width: 16 },
                    { header: "Option", value: (r) => r.o.label, width: 22 },
                    { header: "Dish", value: (r) => r.d.name, width: 26 },
                    { header: "Plates with it", value: (r) => r.d.plates },
                    { header: "Plates of the dish", value: (r) => r.d.dishPlates },
                    { header: "Share", value: (r) => r.d.sharePercent / 100, format: PERCENT },
                    { header: "Extra earned", value: (r) => r.d.extra, format: MONEY },
                  ],
                }),
                sheet({
                  name: "Never picked",
                  rows: report.neverPicked,
                  columns: [
                    { header: "Group", value: (o) => o.group, width: 16 },
                    { header: "Option", value: (o) => o.label, width: 22 },
                    { header: "Extra price", value: (o) => o.priceDelta, format: MONEY },
                    { header: "On dishes", value: (o) => o.dishes.join(", "), width: 40 },
                  ],
                }),
              ]}
            />
          )
        }
    >
      {query.error ? (
        <ErrorText>{extractErrorMessage(query.error)}</ErrorText>
      ) : !report ? (
        <Skeleton className="h-40 rounded-xl" />
      ) : (
        <div className="flex flex-col gap-3">
          {report.options.length === 0 ? (
            <EmptyState
              icon={SlidersHorizontal}
              title="No options picked in this time"
              description="No paid dish had a customization option in the days and hours picked. Options are added to a dish under Food Items → Customization options."
            />
          ) : (
            <>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                <Stat label="Options picked" value={String(report.totals.options)} />
                <Stat label="Times picked" value={String(report.totals.plates)} />
                <Stat label="Extra earned" value={rupee(report.totals.extra)} />
                <Stat
                  label="Plates with an option"
                  value={report.totals.totalPlates ? `${Math.round((report.totals.platesWithOptions / report.totals.totalPlates) * 100)}%` : "0%"}
                  hint={`${report.totals.platesWithOptions} of ${report.totals.totalPlates}`}
                />
              </div>

              <div className="flex flex-col gap-2 sm:flex-row">
                <SearchInput
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search options or dishes"
                  aria-label="Search options"
                  className="flex-1"
                />
                <Select aria-label="Only options of a dish" value={dish} onChange={(e) => setDish(e.target.value)} className="sm:w-52">
                  <option value="">Every dish</option>
                  {dishNames.map(([key, name]) => (
                    <option key={key} value={key}>
                      {name}
                    </option>
                  ))}
                </Select>
                <Select aria-label="Sort options" value={sortBy} onChange={(e) => setSortBy(e.target.value as SortBy)} className="sm:w-48">
                  <option value="plates">Most picked first</option>
                  <option value="extra">Most earned first</option>
                  <option value="share">Highest share first</option>
                  <option value="name">By name</option>
                </Select>
              </div>

              {options.length === 0 ? (
                <p className="py-4 text-center text-sm text-slate-500">No option matches.</p>
              ) : (
                <>
                  {/* Phone: one card per option. */}
                  <ul className="flex flex-col gap-2 md:hidden" data-testid="option-cards">
                    {options.map((o) => (
                      <li key={o.key} className="rounded-lg border border-slate-200 p-3">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            {o.group && <p className="text-xs text-slate-500">{o.group}</p>}
                            <p className="font-medium text-slate-900">{o.label}</p>
                          </div>
                          <Badge tone={o.priceDelta > 0 ? "green" : "gray"}>{price(o.priceDelta)}</Badge>
                        </div>
                        <p className="mt-1 text-xs text-slate-600">
                          Picked on {plates(o.plates)} ({o.sharePercent}% of those dishes) · {o.orders} bill{o.orders === 1 ? "" : "s"}
                          {o.extra ? ` · earned ${rupee(o.extra)}` : ""}
                        </p>
                        <div className="mt-2">
                          <DishList option={o} />
                        </div>
                      </li>
                    ))}
                  </ul>

                  {/* Computer: a table, each row opens its dishes. */}
                  <div className="hidden md:block">
                    <TableWrap>
                      <table className="min-w-[48rem]">
                        <thead>
                          <tr>
                            <th>Option</th>
                            <th className="text-right">Extra price</th>
                            <th className="text-right">Times picked</th>
                            <th className="text-right">Bills</th>
                            <th className="w-40">Share of those dishes</th>
                            <th className="text-right">Extra earned</th>
                            <th>Dishes</th>
                          </tr>
                        </thead>
                        <tbody>
                          {options.map((o) => {
                            const expanded = open === o.key;
                            return (
                              <tr key={o.key} className="align-top">
                                <td>
                                  <p className="font-medium text-slate-900">{o.label}</p>
                                  {o.group && <p className="text-xs text-slate-500">{o.group}</p>}
                                </td>
                                <td className="text-right tabular-nums">{price(o.priceDelta)}</td>
                                <td className="text-right font-medium tabular-nums">{o.plates}</td>
                                <td className="text-right text-slate-600 tabular-nums">{o.orders}</td>
                                <td>
                                  <span className="text-xs text-slate-600 tabular-nums">
                                    {o.sharePercent}% of {o.dishPlates}
                                  </span>
                                  <ShareBar percent={o.sharePercent} />
                                </td>
                                <td className="text-right tabular-nums">{o.extra ? rupee(o.extra) : "—"}</td>
                                <td className="min-w-56">
                                  {expanded || o.dishes.length === 1 ? (
                                    <DishList option={o} />
                                  ) : (
                                    <p className="text-xs text-slate-600">
                                      {o.dishes
                                        .slice(0, 2)
                                        .map((d) => `${d.name} (${d.plates})`)
                                        .join(", ")}
                                      {o.dishes.length > 2 ? ` +${o.dishes.length - 2}` : ""}
                                    </p>
                                  )}
                                  {o.dishes.length > 1 && (
                                    <button
                                      type="button"
                                      className="mt-1 inline-flex items-center gap-1 text-xs font-medium text-orange-700 hover:underline"
                                      onClick={() => setOpen(expanded ? null : o.key)}
                                      aria-expanded={expanded}
                                    >
                                      {expanded ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
                                      {expanded ? "Less" : `By dish (${o.dishes.length})`}
                                    </button>
                                  )}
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
            </>
          )}

          {report.neverPicked.length > 0 && (
            <details className="rounded-lg border border-slate-200 p-3" data-testid="options-never-picked">
              <summary className="cursor-pointer text-sm font-medium text-slate-800">
                Never picked in this time ({report.neverPicked.length})
              </summary>
              <p className="mt-1 text-xs text-slate-500">
                Options on dishes that are on the menu now that nobody chose in the days and hours picked. Mention them
                when taking orders, or remove them to keep the choices short.
              </p>
              <ul className="mt-2 flex flex-col gap-1 text-sm">
                {report.neverPicked.map((o) => (
                  <li key={o.key} className="flex flex-wrap items-baseline justify-between gap-x-3">
                    <span className="text-slate-800">
                      {optionName(o)} <span className="text-xs text-slate-500">{price(o.priceDelta)}</span>
                    </span>
                    <span className="text-xs text-slate-500">{o.dishes.join(", ")}</span>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
      )}
    </Section>
  );
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-lg bg-slate-50 px-3 py-2">
      <p className="text-xs text-slate-500">{label}</p>
      <p className="text-lg font-semibold text-slate-900 tabular-nums">{value}</p>
      {hint && <p className="text-xs text-slate-500 tabular-nums">{hint}</p>}
    </div>
  );
}
