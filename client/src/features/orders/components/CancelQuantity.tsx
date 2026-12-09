import { Minus, Plus } from "lucide-react";

/** How many plates of a line to cancel, from 1 to all of them (for example 2 of 3). */
export function CancelQuantity({
  total,
  value,
  onChange,
}: {
  total: number;
  value: number;
  onChange: (value: number) => void;
}) {
  if (total <= 1) return null;
  const set = (n: number) => onChange(Math.min(total, Math.max(1, n)));
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3">
      <span className="text-sm font-medium text-slate-700">How many to cancel</span>
      <div className="flex items-center gap-2">
        <button
          type="button"
          aria-label="Cancel one less"
          className="flex h-9 w-9 items-center justify-center rounded-md border border-slate-300 bg-white disabled:opacity-40"
          disabled={value <= 1}
          onClick={() => set(value - 1)}
        >
          <Minus size={16} aria-hidden="true" />
        </button>
        <span className="min-w-[4rem] text-center text-base font-semibold tabular-nums">
          {value} of {total}
        </span>
        <button
          type="button"
          aria-label="Cancel one more"
          className="flex h-9 w-9 items-center justify-center rounded-md border border-slate-300 bg-white disabled:opacity-40"
          disabled={value >= total}
          onClick={() => set(value + 1)}
        >
          <Plus size={16} aria-hidden="true" />
        </button>
      </div>
      {value < total && (
        <button type="button" className="text-xs font-medium text-red-600 hover:underline" onClick={() => set(total)}>
          Cancel all {total}
        </button>
      )}
    </div>
  );
}
