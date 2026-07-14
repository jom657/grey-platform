"use client";

// AI Visibility — asks LLMs consumer discovery questions and shows whether the
// client's brand appears, as a prompt × model matrix. Single-client, client-side
// on-demand (slow: several LLM calls), cached 24h with a Refresh button.

import { Loader2, Check, X } from "lucide-react";
import { getLlmVisibility } from "@/actions/analytics";
import { SourceHeader } from "../SourceHeader";
import { SnapshotControls } from "../SnapshotControls";
import { useOnDemandData } from "../use-ondemand-data";
import { ScoreGauge } from "../charts";
import {
  TableCard,
  DataTable,
  Th,
  Td,
  fmtPct,
} from "../source-primitives";
import type { SourceMeta } from "../source-registry";
import type { LlmVisibilityResult } from "@/lib/agents/llm-visibility";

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
      <div className="break-words text-[11px] uppercase tracking-wide text-muted-foreground">
        {label}
      </div>
      <div
        className="mt-1 text-[26px] font-semibold tabular-nums leading-none"
        style={{ color: color ?? "var(--text-0, currentColor)" }}
      >
        {value}
      </div>
      {sub && <div className="mt-1 text-[11px] text-muted-foreground">{sub}</div>}
    </div>
  );
}

function rateColor(rate: number): string {
  if (rate >= 0.5) return "var(--pos, #36d399)";
  if (rate > 0) return "var(--warn, #fbbf24)";
  return "var(--neg, #f87171)";
}

export function LlmVisibilityView({
  magnetClientId,
  meta,
  scopeLabel,
}: {
  magnetClientId: number | null;
  meta: SourceMeta;
  scopeLabel?: string;
}) {
  const cacheKey = magnetClientId != null ? `llm-visibility:${magnetClientId}` : null;
  const { data, error, pending, refresh } = useOnDemandData<LlmVisibilityResult>(
    cacheKey,
    (refresh) => getLlmVisibility(magnetClientId as number, { refresh })
  );

  const notConfigured = (reason: string) => {
    const msg =
      reason === "no-llm"
        ? "No LLM provider key configured — add one at /agents/settings to run AI Visibility."
        : reason === "no-website"
          ? "No business name or website on file for this client."
          : "Analytics data source not configured.";
    return (
      <div className="rounded-2xl border border-amber-500/30 bg-amber-500/[0.08] px-4 py-3 text-[12.5px] text-amber-700 dark:text-amber-300">
        {msg}
      </div>
    );
  };

  // Per-model visibility rate across prompts.
  const perModelRate = (result: Extract<LlmVisibilityResult, { configured: true }>) => {
    const totals = new Map<string, { hit: number; n: number }>();
    for (const row of result.prompts) {
      for (const c of row.cells) {
        const t = totals.get(c.model) ?? { hit: 0, n: 0 };
        t.n += 1;
        if (c.mentioned) t.hit += 1;
        totals.set(c.model, t);
      }
    }
    return result.models.map((m) => {
      const t = totals.get(m) ?? { hit: 0, n: 0 };
      return { model: m, rate: t.n > 0 ? t.hit / t.n : 0 };
    });
  };

  return (
    <div className="space-y-5">
      <SourceHeader meta={meta} scopeLabel={scopeLabel} />

      <SnapshotControls
        fetchedAt={data?.configured ? data.fetchedAt : null}
        pending={pending}
        onRefresh={refresh}
        caveat="Training-knowledge answers · not live ChatGPT/AI Overviews"
      />

      {pending && (
        <div className="flex items-center justify-center gap-2 py-16 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" />
          Querying models… this can take ~10–30s.
        </div>
      )}

      {error && !pending && (
        <div className="rounded-2xl border border-rose-500/30 bg-rose-500/[0.08] px-4 py-3 text-[12.5px] text-rose-700 dark:text-rose-300">
          {error}
        </div>
      )}

      {!pending && data && !data.configured && notConfigured(data.reason)}

      {!pending && data && data.configured && (
        <>
          {/* AI visibility — hero. */}
          <div className="analytics-subcard flex flex-col items-center gap-6 rounded-2xl p-6 sm:flex-row sm:gap-9">
            <ScoreGauge
              value={data.visibilityRate * 100}
              max={100}
              label="AI visibility"
              display={fmtPct(data.visibilityRate, 0)}
              color={rateColor(data.visibilityRate)}
              size={168}
              stroke={11}
            />
            <div className="min-w-0 flex-1 space-y-2 text-center sm:text-left">
              <div className="flex flex-wrap items-center justify-center gap-2 sm:justify-start">
                <span className="text-[16px] font-semibold text-foreground">
                  Share of AI answers
                </span>
                <span
                  className="rounded-full px-2 py-0.5 text-[10px] font-bold tracking-wide"
                  style={{
                    color: rateColor(data.visibilityRate),
                    background: `color-mix(in oklab, ${rateColor(data.visibilityRate)} 15%, transparent)`,
                  }}
                >
                  {data.visibilityRate >= 0.5 ? "STRONG" : data.visibilityRate > 0 ? "EMERGING" : "INVISIBLE"}
                </span>
              </div>
              <p className="mx-auto max-w-[52ch] text-[12.5px] leading-relaxed text-muted-foreground sm:mx-0">
                How often the brand appears when {data.models.length} model
                {data.models.length === 1 ? "" : "s"} answer {data.prompts.length}{" "}
                discovery prompts — the emerging &ldquo;are we recommended by AI?&rdquo; signal.
              </p>
            </div>
          </div>

          {/* Per-model KPI row. */}
          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-3">
            {perModelRate(data).map((m) => (
              <Tile
                key={m.model}
                label={m.model}
                value={fmtPct(m.rate, 0)}
                sub="Mentions across prompts"
                color={rateColor(m.rate)}
              />
            ))}
          </div>

          {/* Turn a wall of ✗ into a read: what 0% (or low) visibility means. */}
          <div
            className="flex items-start gap-3 rounded-2xl border px-4 py-3.5 text-[12.5px] leading-relaxed"
            style={{
              borderColor:
                data.visibilityRate === 0
                  ? "var(--neg-soft, rgba(248,113,113,0.28))"
                  : data.visibilityRate >= 0.5
                    ? "var(--pos-soft, rgba(54,211,153,0.28))"
                    : "var(--warn-soft, rgba(251,191,36,0.28))",
              background:
                data.visibilityRate === 0
                  ? "rgba(248,113,113,0.06)"
                  : data.visibilityRate >= 0.5
                    ? "rgba(54,211,153,0.06)"
                    : "rgba(251,191,36,0.06)",
            }}
          >
            <span
              className="mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] font-bold"
              style={{
                color: rateColor(data.visibilityRate),
                background: `color-mix(in oklab, ${rateColor(data.visibilityRate)} 16%, transparent)`,
              }}
            >
              {data.visibilityRate === 0 ? "!" : data.visibilityRate >= 0.5 ? "✓" : "~"}
            </span>
            <span className="text-foreground/80">
              {data.visibilityRate === 0
                ? `None of the ${data.models.length} model${data.models.length === 1 ? "" : "s"} named this brand across ${data.prompts.length} discovery prompts. That's an opportunity: strengthen authority signals (reviews, citations, mentions on high-authority sites) so models learn to recommend it.`
                : data.visibilityRate >= 0.5
                  ? `Strong — the brand surfaces in ${fmtPct(data.visibilityRate, 0)} of model answers. Keep reinforcing the sources these models draw on.`
                  : `Emerging — the brand appears in ${fmtPct(data.visibilityRate, 0)} of answers. Build more authority signals to lift it into the models' default recommendations.`}
            </span>
          </div>

          <TableCard
            title="Visibility matrix"
            subtitle={`Brand terms: ${data.brandTerms.join(", ") || "—"}`}
          >
            <DataTable>
              <thead>
                <tr>
                  <Th>Prompt</Th>
                  {data.models.map((m) => (
                    <Th key={m} align="right">
                      {m}
                    </Th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.prompts.map((row, i) => {
                  const byModel = new Map(row.cells.map((c) => [c.model, c]));
                  const firstSnippet = row.cells.find((c) => c.mentioned)?.snippet;
                  return (
                    <tr key={i}>
                      <Td>
                        <span style={{ color: "var(--text-0, currentColor)" }}>
                          {row.prompt}
                        </span>
                        {firstSnippet && (
                          <span className="mt-1 block text-[11px] italic text-muted-foreground">
                            &ldquo;{firstSnippet}&rdquo;
                          </span>
                        )}
                      </Td>
                      {data.models.map((m) => {
                        const cell = byModel.get(m);
                        return (
                          <Td key={m} align="right">
                            {cell?.mentioned ? (
                              <Check className="ml-auto h-4 w-4 text-emerald-400" />
                            ) : (
                              <X className="ml-auto h-4 w-4 text-muted-foreground/50" />
                            )}
                          </Td>
                        );
                      })}
                    </tr>
                  );
                })}
              </tbody>
            </DataTable>
          </TableCard>
        </>
      )}
    </div>
  );
}
