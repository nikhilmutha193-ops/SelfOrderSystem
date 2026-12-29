import { forwardRef, type InputHTMLAttributes } from "react";

import { formatTypedMasterKey } from "../code";

/** The box the owner's 16-character master key is typed in: upper case, a dash after every four characters. */
export const MasterKeyField = forwardRef<
  HTMLInputElement,
  Omit<InputHTMLAttributes<HTMLInputElement>, "value" | "onChange" | "type"> & {
    value: string;
    onChange: (value: string) => void;
  }
>(function MasterKeyField({ value, onChange, className = "", ...props }, ref) {
  return (
    <input
      ref={ref}
      type="text"
      inputMode="text"
      autoComplete="off"
      autoCapitalize="characters"
      autoCorrect="off"
      spellCheck={false}
      maxLength={19}
      placeholder="ABCD-EFGH-JKLM-NPQR"
      value={value}
      onChange={(e) => onChange(formatTypedMasterKey(e.target.value))}
      className={`w-full rounded-lg border border-slate-300 bg-white px-3 py-3 text-center font-mono text-lg font-bold tracking-[0.12em] text-slate-900 uppercase placeholder:font-normal placeholder:tracking-[0.08em] placeholder:text-slate-300 focus:border-orange-500 focus:ring-2 focus:ring-orange-500/30 focus:outline-none ${className}`}
      {...props}
    />
  );
});
