import { useState } from "react";

import type { StockUnit } from "../../../lib/types";
import { Input, Select } from "../../../shared/ui/ui";
import { entryUnits } from "../format";

/** A number as typed: six significant digits, so 2.000004 pieces reads 2 and 0.00025 kg stays 0.00025. */
function shown(n: number) {
  return n ? String(Number(n.toPrecision(6))) : "";
}

/**
 * A quantity of a stock item that can be typed in another unit of the same kind (0.2 L for an item counted in ml,
 * 1.5 kg for one counted in g). `value` and `onChange` are always in the item's own unit, which is what is saved, so
 * changing the unit only changes how the number is typed and shown.
 */
export function QuantityField({
  value,
  unit,
  entry,
  onEntryChange,
  onChange,
  label,
  className = "!w-28",
}: {
  value: number;
  unit: StockUnit;
  /** The unit it is typed in, kept by the editor with the line. Not given: the box picks one when it opens. */
  entry?: StockUnit;
  onEntryChange: (entry: StockUnit) => void;
  onChange: (quantityInItemUnit: number) => void;
  label: string;
  className?: string;
}) {
  const options = entryUnits(unit);
  // Opening a saved quantity below one (0.25 kg, 0.166667 dozen) reads better in the smaller unit (250 g, 2 pcs). It is
  // decided once, when the box opens, so it never switches under the fingers while a number is being typed.
  const [opened] = useState(() => (value > 0 && value < 1 ? options.find((o) => o.factor < 1)?.value : undefined));
  const active = options.find((o) => o.value === (entry ?? opened)) ?? options[0];
  const [text, setText] = useState(shown(value / active.factor));

  // What is typed stays as typed while it still means the saved quantity; if the quantity changed from outside (another
  // dish's ingredients were added, a line above was removed) the box shows the saved quantity instead.
  const typed = text === "" ? 0 : Number(text);
  const inStep = Math.abs(typed * active.factor - value) < 1e-6;

  return (
    <>
      <Input
        aria-label={label}
        className={className}
        type="number"
        min={0}
        step="any"
        value={inStep ? text : shown(value / active.factor)}
        onChange={(e) => {
          setText(e.target.value);
          const n = Number(e.target.value);
          // Whole numbers of the item's own unit stay exact; a converted one is kept to 6 decimals.
          onChange(Number.isFinite(n) ? Math.round(n * active.factor * 1e6) / 1e6 : 0);
        }}
      />
      {options.length > 1 ? (
        <Select
          aria-label={`${label} unit`}
          className="!w-24"
          value={active.value}
          onChange={(e) => {
            const next = options.find((o) => o.value === e.target.value) ?? options[0];
            onEntryChange(next.value);
            setText(shown(value / next.factor));
          }}
        >
          {options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.short}
            </option>
          ))}
        </Select>
      ) : (
        <span className="w-8 text-sm text-slate-500">{active.short}</span>
      )}
    </>
  );
}
