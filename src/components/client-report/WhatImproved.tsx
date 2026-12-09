/** Up to `max` (default 3) plain sentences about what got better; hidden when there's nothing to say. */
export function WhatImproved({ improved, subtitle, max = 3 }: { improved: string[]; subtitle?: string; max?: number }) {
  if (improved.length === 0) return null;
  return (
    <section className="report-card">
      <h2 className="text-[17px] font-semibold tracking-tight text-foreground">What improved</h2>
      {subtitle && <p className="mt-0.5 text-sm text-muted-foreground">{subtitle}</p>}
      <ul className="mt-4 space-y-2.5">
        {improved.slice(0, max).map((s, i) => (
          <li key={i} data-improved="" className="flex gap-3 text-[15px] leading-snug text-foreground">
            <span aria-hidden className="mt-[7px] size-1.5 shrink-0 rounded-full bg-[color:var(--report-accent)]" />
            {s}
          </li>
        ))}
      </ul>
    </section>
  );
}
