/** Labelled horizontal bars; each width is the value as a share of the largest. Plain HTML, no scaling. */
export function ShareBars({ rows, label }: { rows: { label: string; value: number; shown: string }[]; label: string }) {
  const max = Math.max(...rows.map((r) => r.value), 0);
  return (
    <ul aria-label={label} className="grid gap-0">
      {rows.map((r) => (
        <li key={r.label} className="grid grid-cols-[minmax(0,9em)_minmax(0,1fr)_4.2em] items-center gap-3 py-1.5 text-[15px]">
          <span className="text-foreground">{r.label}</span>
          <i className="block h-2.5 overflow-hidden rounded-full bg-muted">
            <b className="block h-full rounded-full bg-[color:var(--report-accent)]" style={{ width: `${max > 0 ? Math.round((r.value / max) * 100) : 0}%` }} />
          </i>
          <em className="text-right text-sm not-italic tabular-nums text-muted-foreground">{r.shown}</em>
        </li>
      ))}
    </ul>
  );
}
