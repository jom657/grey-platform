"use client";

// Activity over time on top of a tool's Clients tab, one bar per day or week. Point at a bar, or focus
// the chart and use the arrow keys, to read it; a kind's button shows that kind alone. Renders nothing
// when nothing happened.
import { useState, type KeyboardEvent } from "react";
import type { Bucket } from "@/lib/tool-pages/buckets";
import { cn } from "@/lib/utils";

export type ActivityKind<K extends string> = { key: K; one: string; many: string; label: string };

/** Ink and two greys: colour is kept for things that need attention. */
const BARS = ["bg-foreground", "bg-foreground/35", "bg-foreground/15"];

export const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
export const dateText = (day: string) =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", month: "short", day: "numeric" });

export function ActivityChart<K extends string>({ buckets, kinds: all, one, many, unit = "day", suffix, idle }: {
  /** Oldest first; the last one ends today. */
  buckets: Bucket<K>[];
  /** At most three. */
  kinds: ActivityKind<K>[];
  /** What is counted, e.g. "lead" / "leads". */
  one: string;
  many: string;
  unit?: "day" | "week";
  /** Ends the title, e.g. "in the last 30 days". */
  suffix: string;
  /** The line under the title while no bar is picked. */
  idle?: string;
}) {
  const [only, setOnly] = useState<K | null>(null);
  const [at, setAt] = useState<number | null>(null);

  const of = (b: Bucket<K>, k: K) => (b as Record<K, number>)[k];
  const totalOf = (k: K) => buckets.reduce((n, b) => n + of(b, k), 0);
  const kinds = all.map((k, i) => ({ ...k, bar: BARS[i], total: totalOf(k.key) })).filter((k) => k.total > 0);
  const total = kinds.reduce((n, k) => n + k.total, 0);
  if (total === 0) return null;

  const shown = kinds.filter((k) => !only || k.key === only);
  const sum = (b: Bucket<K>) => shown.reduce((n, k) => n + of(b, k.key), 0);
  const max = Math.max(1, ...buckets.map(sum));
  const picked = at === null ? null : buckets[at];
  const readout = picked
    ? `${unit === "week" ? "Week from " : ""}${dateText(picked.day)}: ${
        sum(picked) === 0 ? `no ${many}` : shown.filter((k) => of(picked, k.key) > 0).map((k) => count(of(picked, k.key), k.one, k.many)).join(", ")
      }`
    : (idle ?? `Pick a ${unit} to see its ${many}`);

  const onKeyDown = (e: KeyboardEvent) => {
    const last = buckets.length - 1;
    const next = { ArrowLeft: Math.max(0, (at ?? last + 1) - 1), ArrowRight: Math.min(last, (at ?? last - 1) + 1), Home: 0, End: last }[e.key];
    if (e.key === "Escape") setAt(null);
    if (next === undefined) return;
    e.preventDefault();
    setAt(next);
  };

  const title = `${count(total, one, many)} ${suffix}`;
  return (
    <section aria-label={title} className="rounded-2xl border border-border bg-card p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <div>
          <h2 className="text-lg font-semibold tracking-tight text-foreground">{title}</h2>
          <p className="min-h-5 text-sm tabular-nums text-muted-foreground" aria-live="polite">{readout}</p>
        </div>
        {kinds.length > 1 ? (
          <div role="group" aria-label="Show only" className="flex flex-wrap gap-1">
            {kinds.map((k) => (
              <button
                key={k.key}
                type="button"
                aria-pressed={only === k.key}
                onClick={() => setOnly(only === k.key ? null : k.key)}
                className={cn(
                  "inline-flex h-8 items-center gap-2 rounded-full px-3 text-sm font-medium text-foreground outline-none transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring",
                  only === k.key && "bg-secondary hover:bg-secondary",
                )}
              >
                <span aria-hidden className={cn("size-2.5 rounded-[3px]", k.bar)} />
                {k.label}
                <span className="tabular-nums text-muted-foreground">{k.total}</span>
              </button>
            ))}
          </div>
        ) : null}
      </div>

      <div
        role="group"
        aria-label={`${many} per ${unit}. Use the left and right arrow keys to read each ${unit}.`}
        tabIndex={0}
        onKeyDown={onKeyDown}
        onBlur={() => setAt(null)}
        onPointerLeave={() => setAt(null)}
        className="mt-4 flex h-24 items-stretch rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-4 focus-visible:ring-offset-card"
      >
        {buckets.map((b, i) => (
          <div
            key={b.day}
            aria-hidden
            onPointerEnter={() => setAt(i)}
            onPointerDown={() => setAt(i)}
            className={cn("flex min-w-0 flex-1 flex-col justify-end gap-px px-px transition-opacity duration-150 sm:px-[3px]", at !== null && at !== i && "opacity-35")}
          >
            {sum(b) === 0 ? (
              <span className="h-0.5 rounded-full bg-border" />
            ) : (
              [...shown].reverse().map((k) =>
                of(b, k.key) > 0 ? (
                  <span
                    key={k.key}
                    style={{ height: `${(of(b, k.key) / max) * 100}%` }}
                    className={cn("min-h-1 rounded-[3px] transition-[height] duration-200 ease-out motion-reduce:transition-none", k.bar)}
                  />
                ) : null,
              )
            )}
          </div>
        ))}
      </div>
      <div aria-hidden className="mt-2 flex justify-between text-xs tabular-nums text-muted-foreground">
        <span>{dateText(buckets[0].day)}</span>
        <span>{dateText(buckets[Math.floor(buckets.length / 2)].day)}</span>
        <span>{unit === "week" ? "This week" : "Today"}</span>
      </div>
    </section>
  );
}
