import { useId, type InputHTMLAttributes } from "react";

export const EDIT_INPUT = "mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-slate-900";

type EditFieldProps = Omit<InputHTMLAttributes<HTMLInputElement>, "value" | "onChange"> & {
  label: string;
  value: string;
  onChange: (value: string) => void;
  /** Shown under the field, in red, as an alert: replaces the hint. */
  error?: string;
  hint?: string;
};

/** A labelled text input for the edit form, with its hint or error under it. */
export function EditField({ label, value, onChange, error, hint, ...input }: EditFieldProps) {
  const messageId = useId();
  const message = error ?? hint;
  return (
    <div>
      <label className="block text-sm font-medium text-slate-700">
        {label}
        <input
          {...input}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          aria-invalid={error ? true : undefined}
          aria-describedby={message ? messageId : undefined}
          className={EDIT_INPUT}
        />
      </label>
      {message && (
        <p id={messageId} role={error ? "alert" : undefined} className={`mt-1 text-xs ${error ? "text-red-600" : "text-slate-500"}`}>
          {message}
        </p>
      )}
    </div>
  );
}
