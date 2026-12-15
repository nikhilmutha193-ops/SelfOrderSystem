import { PickerSelect, type PickerOption } from "./PickerSelect";

export const MONTHS = [
  { value: "01", label: "January" },
  { value: "02", label: "February" },
  { value: "03", label: "March" },
  { value: "04", label: "April" },
  { value: "05", label: "May" },
  { value: "06", label: "June" },
  { value: "07", label: "July" },
  { value: "08", label: "August" },
  { value: "09", label: "September" },
  { value: "10", label: "October" },
  { value: "11", label: "November" },
  { value: "12", label: "December" },
];

const MONTH_OPTIONS: PickerOption[] = MONTHS.map((m) => ({ ...m, short: m.label.slice(0, 3) }));
const DAY_OPTIONS: PickerOption[] = Array.from({ length: 31 }, (_, i) => ({
  value: String(i + 1).padStart(2, "0"),
  label: String(i + 1),
}));

/** Day and month pickers for a "MM-DD" birthday (no year - see Customer.birthday). Shared by every place that asks
 *  for a guest's birthday so the markup and options stay in sync. They open as small grids (`PickerSelect`) because
 *  the browser's own list of 31 days or 12 months runs the height of the screen. */
export function BirthdayFields({
  day,
  month,
  onDayChange,
  onMonthChange,
}: {
  day: string;
  month: string;
  onDayChange: (value: string) => void;
  onMonthChange: (value: string) => void;
}) {
  return (
    <div className="flex gap-2">
      <PickerSelect label="Day" placeholder="Day" value={day} onChange={onDayChange} options={DAY_OPTIONS} columns={7} />
      <PickerSelect
        label="Month"
        placeholder="Month"
        value={month}
        onChange={onMonthChange}
        options={MONTH_OPTIONS}
        columns={3}
      />
    </div>
  );
}
