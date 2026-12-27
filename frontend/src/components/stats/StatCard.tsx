import { useId, type ReactNode } from "react";

/* A card of the Statistics page: a heading, an optional hint, then the chart or list. The page lays the cards in CSS
   columns, so that a short card leaves no hole beside a tall one. */
export function StatCard({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  const titleId = useId();
  return (
    <section aria-labelledby={titleId} className="mb-5 break-inside-avoid rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <h3 id={titleId} className="text-base font-semibold tracking-tight text-slate-900">
        {title}
      </h3>
      {hint && <p className="mt-1 text-sm text-slate-500">{hint}</p>}
      <div className="mt-4">{children}</div>
    </section>
  );
}
