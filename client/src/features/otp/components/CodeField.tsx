import { forwardRef, type InputHTMLAttributes } from "react";

import { formatTypedCode } from "../code";

/** The box a 6-character sign-in code is typed in: big, spaced, always upper case; a dash is added after three. */
export const CodeField = forwardRef<
  HTMLInputElement,
  Omit<InputHTMLAttributes<HTMLInputElement>, "value" | "onChange" | "type"> & {
    value: string;
    onChange: (value: string) => void;
  }
>(function CodeField({ value, onChange, className = "", ...props }, ref) {
  return (
    <input
      ref={ref}
      type="text"
      inputMode="text"
      autoComplete="one-time-code"
      autoCapitalize="characters"
      autoCorrect="off"
      spellCheck={false}
      maxLength={7}
      placeholder="ABC-123"
      value={value}
      onChange={(e) => onChange(formatTypedCode(e.target.value))}
      className={`w-full rounded-lg border border-slate-300 bg-white px-3 py-3 text-center font-mono text-2xl font-bold tracking-[0.3em] text-slate-900 uppercase placeholder:font-normal placeholder:tracking-[0.2em] placeholder:text-slate-300 focus:border-orange-500 focus:ring-2 focus:ring-orange-500/30 focus:outline-none ${className}`}
      {...props}
    />
  );
});
