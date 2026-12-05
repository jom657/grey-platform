/** Up to five plain sentences about what got better; hidden when there's nothing to say. */
export function WhatImproved({ improved }: { improved: string[] }) {
  if (improved.length === 0) return null;
  return (
    <section className="rounded-2xl border border-border bg-card p-5">
      <h2 className="text-lg font-semibold text-foreground">What improved</h2>
      <ul className="mt-3 space-y-1.5">
        {improved.map((s) => (
          <li key={s} className="flex gap-2 text-[15px] text-foreground">
            <span aria-hidden className="text-[color:var(--report-accent)]">•</span>
            {s}
          </li>
        ))}
      </ul>
    </section>
  );
}
