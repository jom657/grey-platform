"use client";

// AI Visibility — asks LLMs consumer discovery questions and shows whether the
// client's brand appears, as a prompt × model matrix. Single-client, client-side
// on-demand (slow: several LLM calls), cached 24h with a Refresh button.

import { useEffect, useState, useTransition } from "react";
import { Loader2, RefreshCw, Check, X } from "lucide-react";
import { getLlmVisibility } from "@/actions/analytics";
import { SourceHeader } from "../SourceHeader";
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
      <div className="text-[11px] uppercase tracking-wide text-muted-foreground">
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
  const [data, setData] = useState<LlmVisibilityResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const run = (bypassCache: boolean) => {
    if (magnetClientId == null) return;
    setError(null);
    if (bypassCache) setData(null);
    startTransition(async () => {
      try {
        setData(await getLlmVisibility(magnetClientId, { bypassCache }));
      } catch (e) {
        setError(e instanceof Error ? e.message : "Failed to load AI Visibility.");
      }
    });
  };

  useEffect(() => {
    if (magnetClientId == null) return;
    setError(null);
    setData(null);
    startTransition(async () => {
      try {
        setData(await getLlmVisibility(magnetClientId, {}));
      } catch (e) {
        setError(e instanceof Error ? e.message : "Failed to load AI Visibility.");
      }
    });
  }, [magnetClientId]);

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

      <div className="flex items-center justify-between gap-3">
        <p className="text-[12px] leading-relaxed text-muted-foreground">
          Reflects each model&rsquo;s training-knowledge answers — not live ChatGPT
          or Google AI Overviews.
        </p>
        <button
          type="button"
          onClick={() => run(true)}
          disabled={pending || magnetClientId == null}
          className="inline-flex items-center gap-1.5 rounded-md border border-border/60 bg-muted/40 px-3 py-1.5 text-xs font-medium text-muted-foreground hover:text-foreground disabled:opacity-60"
        >
          <RefreshCw className={pending ? "h-3.5 w-3.5 animate-spin" : "h-3.5 w-3.5"} />
          Refresh
        </button>
      </div>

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
          <div className="grid gap-3.5 grid-cols-2 sm:grid-cols-4">
            <Tile
              label="AI visibility"
              value={fmtPct(data.visibilityRate, 0)}
              sub="Answers mentioning the brand"
              color={rateColor(data.visibilityRate)}
            />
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
