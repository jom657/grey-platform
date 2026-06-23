"use client";

// Site Health (Core Web Vitals via PageSpeed). Single-client, client-side
// on-demand fetch (PageSpeed is slow). Shows the CrUX pass/fail assessment, the
// Lighthouse performance score, and LCP/INP/CLS tiles.

import { useEffect, useState, useTransition } from "react";
import { Loader2, ExternalLink, Smartphone, Monitor } from "lucide-react";
import { getSiteHealth } from "@/actions/analytics";
import { cn } from "@/lib/utils";
import { SourceHeader } from "../SourceHeader";
import { TableCard } from "../source-primitives";
import type { SourceMeta } from "../source-registry";
import type {
  CwvCategory,
  PsiStrategy,
  SiteHealthResult,
} from "@/lib/pagespeed/types";

const CAT_TONE: Record<CwvCategory, { color: string; label: string }> = {
  good: { color: "var(--pos, #36d399)", label: "Good" },
  ni: { color: "var(--warn, #fbbf24)", label: "Needs work" },
  poor: { color: "var(--neg, #f87171)", label: "Poor" },
  none: { color: "var(--text-3, #64748b)", label: "—" },
};

function scoreCategory(score: number | null): CwvCategory {
  if (score == null) return "none";
  if (score >= 90) return "good";
  if (score >= 50) return "ni";
  return "poor";
}

function Tile({
  label,
  value,
  sub,
  color,
}: {
  label: string;
  value: string;
  sub?: string;
  color?: string;
}) {
  return (
    <div className="analytics-subcard rounded-xl p-4">
      <div className="text-[11px] uppercase tracking-wide text-muted-foreground">
        {label}
      </div>
      <div
        className="mt-1 text-[26px] font-semibold tabular-nums leading-none"
        style={{ color: color ?? "var(--text-0, currentColor)" }}
      >
        {value}
      </div>
      {sub && (
        <div className="mt-1 text-[11px] text-muted-foreground">{sub}</div>
      )}
    </div>
  );
}

export function SiteHealthView({
  magnetClientId,
  meta,
  scopeLabel,
}: {
  magnetClientId: number | null;
  meta: SourceMeta;
  scopeLabel?: string;
}) {
  const [strategy, setStrategy] = useState<PsiStrategy>("mobile");
  const [data, setData] = useState<SiteHealthResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    if (magnetClientId == null) return;
    setError(null);
    setData(null);
    startTransition(async () => {
      try {
        setData(await getSiteHealth(magnetClientId, strategy));
      } catch (e) {
        setError(e instanceof Error ? e.message : "Failed to load Site Health.");
      }
    });
  }, [magnetClientId, strategy]);

  const notConfiguredNote = (reason: string) => {
    const msg =
      reason === "env-missing"
        ? "PageSpeed not configured — set PAGESPEED_API_KEY to enable Site Health."
        : reason === "no-website"
          ? "No website on file for this client — add one to run a Site Health check."
          : "Analytics data source not configured.";
    return (
      <div className="rounded-2xl border border-amber-500/30 bg-amber-500/[0.08] px-4 py-3 text-[12.5px] text-amber-700 dark:text-amber-300">
        {msg}
      </div>
    );
  };

  return (
    <div className="space-y-5">
      <SourceHeader meta={meta} scopeLabel={scopeLabel} />

      {/* Strategy toggle — mobile (ranking-relevant) vs desktop. Switching
          refetches; results are cached 12h per (site, strategy). */}
      <div className="inline-flex items-center gap-1 rounded-lg border border-border/60 bg-muted/40 p-0.5">
        {(["mobile", "desktop"] as const).map((s) => {
          const Icon = s === "mobile" ? Smartphone : Monitor;
          const active = strategy === s;
          return (
            <button
              key={s}
              type="button"
              onClick={() => setStrategy(s)}
              disabled={pending}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium capitalize transition-colors disabled:opacity-60",
                active
                  ? "bg-primary/12 text-primary ring-1 ring-inset ring-primary/25"
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              <Icon className="h-3.5 w-3.5" />
              {s}
            </button>
          );
        })}
      </div>

      {pending && (
        <div className="flex items-center justify-center gap-2 py-16 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" />
          Running PageSpeed ({strategy})… this can take ~10–20s.
        </div>
      )}

      {error && !pending && (
        <div className="rounded-2xl border border-rose-500/30 bg-rose-500/[0.08] px-4 py-3 text-[12.5px] text-rose-700 dark:text-rose-300">
          {error}
        </div>
      )}

      {!pending && data && !data.configured && notConfiguredNote(data.reason)}

      {!pending && data && data.configured && (
        <>
          <div className="grid gap-3.5 grid-cols-2 sm:grid-cols-4">
            <Tile
              label="Core Web Vitals"
              value={CAT_TONE[data.overallCwv].label}
              sub={data.hasFieldData ? "Real-user assessment" : "Lab estimate"}
              color={CAT_TONE[data.overallCwv].color}
            />
            <Tile
              label="Performance"
              value={data.performanceScore == null ? "—" : String(data.performanceScore)}
              sub="Lighthouse score / 100"
              color={CAT_TONE[scoreCategory(data.performanceScore)].color}
            />
            {data.metrics.slice(0, 2).map((m) => (
              <Tile
                key={m.key}
                label={m.key}
                value={m.display}
                sub={`${m.label} · ${m.source === "field" ? "real-user" : "lab"}`}
                color={CAT_TONE[m.category].color}
              />
            ))}
          </div>

          {data.metrics.length > 2 && (
            <div className="grid gap-3.5 grid-cols-2 sm:grid-cols-4">
              {data.metrics.slice(2).map((m) => (
                <Tile
                  key={m.key}
                  label={m.key}
                  value={m.display}
                  sub={`${m.label} · ${m.source === "field" ? "real-user" : "lab"}`}
                  color={CAT_TONE[m.category].color}
                />
              ))}
            </div>
          )}

          <TableCard
            title="About this check"
            subtitle={`${data.strategy === "mobile" ? "Mobile" : "Desktop"} · ${data.hasFieldData ? "real-user (CrUX) field data" : "lab data — site lacks enough real-user data for field metrics"}`}
          >
            <div className="px-5 py-4 text-[12.5px] text-muted-foreground">
              Core Web Vitals are a confirmed Google ranking factor. LCP measures
              loading, INP responsiveness, CLS visual stability.{" "}
              <a
                href={`https://pagespeed.web.dev/analysis?url=${encodeURIComponent(data.url)}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-primary hover:underline"
              >
                View full PageSpeed report
                <ExternalLink className="h-3 w-3" />
              </a>
            </div>
          </TableCard>
        </>
      )}
    </div>
  );
}
