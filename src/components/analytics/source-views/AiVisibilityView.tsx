"use client";

// AI Visibility: do ChatGPT, Gemini and Google AI Mode name or link this client when customers ask
// for its services in its cities? Stored monthly checks (src/lib/ai-visibility), a trend, the engine
// split and a question grid. Reading never spends; Refresh starts one check (once a day).

import { cn } from "@/lib/utils";
import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { Loader2, RefreshCw, Sparkles } from "lucide-react";
import { getAiVisibility, refreshAiVisibility } from "@/actions/analytics";
import { SourceHeader } from "../SourceHeader";
import { AnalyticsCard } from "../AnalyticsCard";
import { BarList, ChartCard, EmptyStateCard, TableCard, DataTable, Th, Td } from "../source-primitives";
import type { SourceMeta } from "../source-registry";
import type { AiVisibilityView as View } from "@/lib/ai-visibility/view";

const POLL_MS = 5000;
const pct = (n: number) => `${Math.round(n * 100)}%`;
const day = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const monthLabel = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString("en-US", { month: "short", timeZone: "UTC" });

function Notice({ children, tone = "muted" }: { children: React.ReactNode; tone?: "muted" | "warn" }) {
  return (
    <div
      className={
        tone === "warn"
          ? "rounded-xl border border-amber-500/30 bg-amber-500/[0.08] px-4 py-3 text-[13px] text-amber-800 dark:text-amber-200"
          : "rounded-xl border border-border bg-card px-4 py-3 text-[13px] text-muted-foreground"
      }
    >
      {children}
    </div>
  );
}

function Change({ score, prev }: { score: number; prev: number | null }) {
  if (prev === null) return null;
  const pts = Math.round((score - prev) * 100);
  if (pts === 0) return <span className="text-[13px] text-muted-foreground">No change since last month</span>;
  return (
    <span className={`text-[13px] font-medium ${pts > 0 ? "text-[var(--an-up)]" : "text-[var(--an-down)]"}`}>
      {pts > 0 ? "▲" : "▼"} {Math.abs(pts)} pts since last month
    </span>
  );
}

function Trend({ points }: { points: View["trend"] }) {
  if (points.length < 2) return null;
  return (
    <div className="mt-4" aria-label="Monthly trend">
      <div className="flex h-14 items-end gap-1.5">
        {points.map((p) => (
          <div key={p.month} className="flex h-full min-w-0 flex-1 flex-col justify-end" title={`${monthLabel(p.month)}: ${pct(p.score)}`}>
            <div className="w-full rounded-t-[4px] bg-[var(--an-series)]" style={{ height: `${Math.max(p.score * 100, 4)}%`, opacity: 0.35 + 0.65 * p.score }} />
          </div>
        ))}
      </div>
      <div className="mt-1 flex gap-1.5">
        {points.map((p) => (
          <span key={p.month} className="min-w-0 flex-1 truncate text-center text-[11px] text-muted-foreground">
            {monthLabel(p.month)}
          </span>
        ))}
      </div>
    </div>
  );
}

/** A filled dot when the answer names the client; a ringed dot when it also links the website. */
function Dot({ linked }: { linked: boolean }) {
  return (
    <span
      className={cn(
        "inline-block h-2.5 w-2.5 shrink-0 rounded-full bg-[var(--an-series)]",
        linked && "outline outline-[1.5px] outline-offset-2 outline-[var(--an-series)]",
      )}
    />
  );
}

function Mark({ cell }: { cell: { status: "ok" | "error"; found: boolean; how: "link" | "name" | null } | undefined }) {
  if (!cell || cell.status === "error") return <span className="text-muted-foreground" title="No answer this time">–</span>;
  if (!cell.found) return <span className="inline-block h-2.5 w-2.5 rounded-full border-[1.5px] border-[var(--an-grey)]" title="Not mentioned" />;
  const label = cell.how === "link" ? "Linked" : "Named";
  // On a phone the word is hidden so the question keeps the width; the dot's shape still tells them apart.
  return (
    <span className="inline-flex items-center gap-1.5 text-[12.5px] font-medium text-foreground" title={label}>
      <Dot linked={cell.how === "link"} />
      <span className="sr-only sm:not-sr-only">{label}</span>
    </span>
  );
}

const MARK_LEGEND = (
  <span className="inline-flex flex-wrap items-center gap-x-3 gap-y-1">
    <span className="inline-flex items-center gap-1.5"><Dot linked /> Linked: the answer links your website.</span>
    <span className="inline-flex items-center gap-1.5"><Dot linked={false} /> Named: it names your business.</span>
  </span>
);

export function AiVisibilityView({
  clientId,
  meta,
  scopeLabel,
  initial,
  clientFacing = false,
}: {
  clientId: string | null;
  meta: SourceMeta;
  scopeLabel?: string;
  /** Already read by the page (it decides whether the tab shows). */
  initial?: View | null;
  clientFacing?: boolean;
}) {
  // What this view read itself (after a Refresh or its own first read) wins over what the page passed;
  // the page's read can arrive after this view mounted, so it's read here, not copied into state once.
  const [own, setView] = useState<View | null>(null);
  const view = own ?? initial ?? null;
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [open, setOpen] = useState<number | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const load = useCallback(async () => {
    if (!clientId) return;
    try {
      setView(await getAiVisibility(clientId));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't load AI visibility");
    }
  }, [clientId]);

  // The page passes what it already read; the view is keyed per client, so only load when it didn't.
  useEffect(() => {
    if (initial || !clientId) return;
    let cancelled = false;
    getAiVisibility(clientId)
      .then((v) => {
        if (!cancelled) setView(v);
      })
      .catch((e: unknown) => {
        if (!cancelled) setError(e instanceof Error ? e.message : "Couldn't load AI visibility");
      });
    return () => {
      cancelled = true;
    };
  }, [initial, clientId]);

  // While a check runs, re-read every few seconds.
  useEffect(() => {
    if (!view?.running) return;
    timer.current = setTimeout(() => void load(), POLL_MS);
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, [view, load]);

  const refresh = () =>
    start(async () => {
      if (!clientId) return;
      setMessage(null);
      try {
        const res = await refreshAiVisibility(clientId);
        if (!res.ok) setMessage(res.error);
        await load();
      } catch (e) {
        setMessage(e instanceof Error ? e.message : "Couldn't start a check");
      }
    });

  const running = !!view?.running;
  const blockedUntil = view?.refreshAfter ? new Date(view.refreshAfter) : null;

  const right =
    view?.canRefresh && !clientFacing ? (
      <button
        type="button"
        onClick={refresh}
        disabled={pending || running || !!blockedUntil}
        title={blockedUntil ? `You can refresh once a day; next after ${blockedUntil.toLocaleString()}` : undefined}
        className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-card px-3 py-1.5 text-xs font-medium text-foreground transition-colors hover:border-primary/40 disabled:opacity-60"
      >
        {running || pending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
        {running ? "Checking…" : "Refresh"}
      </button>
    ) : null;

  const header = <SourceHeader meta={meta} scopeLabel={scopeLabel} right={right ?? <span />} clientFacing={clientFacing} />;

  if (!view) {
    return (
      <div className="space-y-5">
        {header}
        {error ? (
          <Notice tone="warn">{error}</Notice>
        ) : (
          <div className="flex items-center justify-center gap-2 py-16 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading…
          </div>
        )}
      </div>
    );
  }

  const latest = view.latest;
  const schedule = !clientFacing && (view.nextCheck || latest) && (
    <p className="text-[12.5px] text-muted-foreground">
      {latest ? `Checked ${day(latest.checkedAt)}` : "Not checked yet"}
      {view.nextCheck && !running ? ` · Next check ${day(view.nextCheck)}` : ""}
      {running ? " · A check is running (about 2 minutes)" : ""}
      {blockedUntil && !running ? ` · Refresh again after ${blockedUntil.toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}` : ""}
      {view.costUsd != null ? ` · Last check cost $${view.costUsd.toFixed(3)}` : ""}
    </p>
  );

  return (
    <div className="space-y-5">
      {header}
      {schedule}
      {message && <Notice tone="warn">{message}</Notice>}
      {!clientFacing && view.paused && <Notice tone="warn">Checks paused after two failures this month; press Refresh to try again.</Notice>}
      {!clientFacing && view.error && <Notice tone="warn">{view.error}</Notice>}
      {view.state === "off" && <Notice>AI visibility is off for this agency. Turn it on in the agency&apos;s features.</Notice>}
      {view.state === "not-configured" && <Notice>{view.costUsd !== undefined ? "DataForSEO isn't set up on this server." : "AI visibility isn't available yet."}</Notice>}
      {view.state === "no-services" && !latest && <Notice>Add the client&apos;s services in the Client Brain to start AI visibility checks.</Notice>}

      {!latest && (view.state === "none" || view.state === "no-services") && (
        <EmptyStateCard
          icon={Sparkles}
          title="No AI visibility check yet"
          description={
            view.state === "no-services"
              ? "Checks ask ChatGPT, Gemini and Google AI Mode for the client's services in its cities."
              : view.canRefresh
                ? "Press Refresh to run the first check, or wait for the monthly one."
                : "The first check runs soon."
          }
        />
      )}

      {latest && (
        <>
          <div className="grid gap-3.5 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,2fr)]">
            <AnalyticsCard>
              <div className="px-1 py-1">
                <p className="text-[13px] text-muted-foreground">AI answers that recommend you</p>
                <p className="mt-1 flex flex-wrap items-baseline gap-x-2">
                  <span className="text-[40px] font-semibold leading-none tracking-tight tabular-nums text-foreground">{pct(latest.score)}</span>
                  <span className="text-[14px] text-muted-foreground">
                    {latest.found} of {latest.answers} answers
                  </span>
                </p>
                <div className="mt-1.5">
                  <Change score={latest.score} prev={view.prevScore} />
                </div>
                <Trend points={view.trend} />
              </div>
            </AnalyticsCard>
            <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-3">
              {latest.engines.map((e) => (
                <AnalyticsCard key={e.engine}>
                  <div className="px-1 py-1">
                    <p className="text-[13px] text-muted-foreground">{e.label}</p>
                    <p className="mt-1 text-[28px] font-semibold leading-none tabular-nums text-foreground">
                      {e.answers ? `${e.found} / ${e.answers}` : "–"}
                    </p>
                    <p className="mt-1.5 text-[12.5px] text-muted-foreground">{e.answers ? `${pct(e.found / e.answers)} of its answers` : "No answers this time"}</p>
                  </div>
                </AnalyticsCard>
              ))}
            </div>
          </div>

          <TableCard title="Questions customers ask" subtitle={MARK_LEGEND} maxHeight={null}>
            <DataTable>
              <thead>
                <tr>
                  <Th>Question</Th>
                  {latest.engines.map((e) => (
                    <Th key={e.engine}>{e.label}</Th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {latest.questions.map((q, i) => {
                  const snippets = q.cells.filter((c) => c.snippet);
                  const canOpen = !clientFacing && snippets.length > 0;
                  return (
                    <tr key={i} className={canOpen ? "cursor-pointer" : undefined} onClick={canOpen ? () => setOpen(open === i ? null : i) : undefined}>
                      <Td>
                        <span className="text-foreground">{q.text}</span>
                        {open === i &&
                          snippets.map((c) => (
                            <span key={c.engine} className="mt-1 block text-[12px] italic text-muted-foreground">
                              {latest.engines.find((e) => e.engine === c.engine)?.label}: &ldquo;{c.snippet}&rdquo;
                            </span>
                          ))}
                      </Td>
                      {latest.engines.map((e) => (
                        <Td key={e.engine}>
                          <Mark cell={q.cells.find((c) => c.engine === e.engine)} />
                        </Td>
                      ))}
                    </tr>
                  );
                })}
              </tbody>
            </DataTable>
          </TableCard>

          {!clientFacing && (latest.named?.length || latest.sources?.length) ? (
            <div className="grid gap-3.5 md:grid-cols-2">
              <ChartCard title="Also recommended" subtitle="Other businesses the answers named">
                <BarList data={(latest.named ?? []).map((n) => ({ label: n.name, value: n.count }))} />
              </ChartCard>
              <ChartCard title="Most cited sites" subtitle="Where the answers got their information">
                <BarList data={(latest.sources ?? []).map((s) => ({ label: s.domain, value: s.count }))} />
              </ChartCard>
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}
