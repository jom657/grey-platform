const MAX = 3;

/** Up to three plain sentences about what got better; hidden when there's nothing to say. */
export function WhatImproved({ improved, subtitle }: { improved: string[]; subtitle?: string }) {
  if (improved.length === 0) return null;
  return (
    <section>
      <h2 className="text-lg font-semibold text-foreground">What improved</h2>
      {subtitle && <p className="text-sm text-muted-foreground">{subtitle}</p>}
      <ul className="mt-3 space-y-1.5">
        {improved.slice(0, MAX).map((s) => (
          <li key={s} className="flex gap-2 text-[15px] text-foreground">
            <span aria-hidden className="text-[color:var(--report-accent)]">•</span>
            {s}
          </li>
        ))}
      </ul>
    </section>
  );
}
