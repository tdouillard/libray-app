import { useId, type ReactNode } from "react";

/* One labelled input of the source form. `children` gets the id to give to the input (label and input stay linked). */
export const inputClass = "w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-sm";
export const buttonClass = "rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-medium hover:bg-slate-50 disabled:opacity-50";

export function Field({ label, hint, children }: { label: string; hint?: string; children: (id: string) => ReactNode }) {
  const id = useId();
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="block text-sm font-medium text-slate-700">
        {label}
      </label>
      {children(id)}
      {hint && <p className="break-words text-xs text-slate-500">{hint}</p>}
    </div>
  );
}
