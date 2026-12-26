import { Clock } from "lucide-react";

import type { HourRange } from "../../../lib/types";
import { Card, Field, Select } from "../../../shared/ui/ui";
import { HOUR_PRESETS, hourLabel, hourRangeText, sameRange } from "../hours";

const START_HOURS = Array.from({ length: 24 }, (_, h) => h);
const END_HOURS = Array.from({ length: 24 }, (_, h) => h + 1);

/** Time of day for the Menu engineering tab: the whole day, a quick pick, or a From hour and a To hour. */
export function HourFilter({ value, onChange }: { value: HourRange | null; onChange: (next: HourRange | null) => void }) {
  const from = value?.fromHour ?? 0;
  const to = value?.toHour ?? 24;
  const set = (fromHour: number, toHour: number) => {
    if (fromHour === 0 && toHour === 24) return onChange(null);
    // The same start and end would be no time at all: move the end one hour on.
    if (fromHour === toHour % 24 && toHour !== 24) return onChange({ fromHour, toHour: (fromHour % 24) + 1 });
    onChange({ fromHour, toHour });
  };

  return (
    <Card padding="sm" className="sm:p-4" data-testid="hour-filter">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-end">
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <p className="flex items-center gap-1.5 text-sm font-semibold text-slate-800">
            <Clock size={15} aria-hidden="true" className="text-slate-500" />
            Time of day
          </p>
          <div className="flex flex-wrap gap-2">
            {HOUR_PRESETS.map((p) => {
              const active = sameRange(p.range, value);
              return (
                <button
                  key={p.label}
                  type="button"
                  aria-pressed={active}
                  onClick={() => onChange(p.range)}
                  className={`rounded-full border px-3 py-1 text-xs font-medium whitespace-nowrap ${
                    active
                      ? "border-orange-600 bg-orange-600 text-white"
                      : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
                  }`}
                >
                  {p.label}
                  {p.range && (
                    <span className={active ? "text-orange-100" : "text-slate-400"}>
                      {" "}
                      {hourLabel(p.range.fromHour)}–{hourLabel(p.range.toHour)}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
        <div className="grid grid-cols-2 gap-2 sm:flex">
          <Field label="From" htmlFor="hour-from" className="sm:w-32">
            <Select id="hour-from" value={from} onChange={(e) => set(Number(e.target.value), to)}>
              {START_HOURS.map((h) => (
                <option key={h} value={h}>
                  {hourLabel(h)}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="To" htmlFor="hour-to" className="sm:w-32">
            <Select id="hour-to" value={to} onChange={(e) => set(from, Number(e.target.value))}>
              {END_HOURS.map((h) => (
                <option key={h} value={h}>
                  {h === 24 ? "Midnight" : hourLabel(h)}
                </option>
              ))}
            </Select>
          </Field>
        </div>
      </div>
      <p className="mt-2 text-xs text-slate-500">
        {value
          ? `Showing dishes sent to the kitchen from ${hourRangeText(value)}, on the days picked above.`
          : "Showing dishes sent to the kitchen at any time of day, on the days picked above."}
      </p>
    </Card>
  );
}
