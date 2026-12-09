"use client";

import { Fragment, useCallback, useEffect, useState } from "react";
import { AlertTriangle, Check, Download, ExternalLink, Info, Loader2, RefreshCw, RotateCcw, SkipForward, Sparkles } from "lucide-react";
import { toast } from "sonner";
import type { SeoSkipReason } from "@prisma/client";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import type { FixDetail } from "@/actions/seo-fixes";
import { CopyButton, LiveChip, TYPE_LABEL, TypeChip, fmtPct, fmtSigned, pathOf } from "./fix-shared";
import { SKIP_LABEL, SkipDialog } from "./SkipDialog";
import { teamSeoFixActions, type SeoFixActions, type SeoFixHost } from "./seo-fix-actions";

type Obj = Record<string, unknown>;
const str = (v: unknown) => (typeof v === "string" ? v : "");

const LINK_BTN =
  "inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11.5px] font-medium text-primary ring-1 ring-inset ring-primary/25 hover:bg-primary/10";

function Section({ title, children, right }: { title: string; children: React.ReactNode; right?: React.ReactNode }) {
  return (
    <section className="space-y-2.5">
      <div className="flex min-h-7 flex-wrap items-center justify-between gap-2">
        <h3 className="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">{title}</h3>
        {right}
      </div>
      {children}
    </section>
  );
}

function Note({ tone, children }: { tone: "amber" | "sky" | "rose"; children: React.ReactNode }) {
  const cls = {
    amber: "bg-amber-500/10 text-amber-700 dark:text-amber-300 ring-amber-500/25",
    sky: "bg-sky-500/10 text-sky-700 dark:text-sky-300 ring-sky-500/25",
    rose: "bg-rose-500/10 text-rose-700 dark:text-rose-300 ring-rose-500/25",
  }[tone];
  const Icon = tone === "sky" ? Info : AlertTriangle;
  return (
    <div className={`flex items-start gap-2 rounded-lg px-3 py-2 text-[12.5px] leading-relaxed ring-1 ring-inset ${cls}`}>
      <Icon className="mt-0.5 h-3.5 w-3.5 shrink-0" />
      <div>{children}</div>
    </div>
  );
}

function Counted({ label, text, max, min }: { label: string; text: string; max: number; min?: number }) {
  const n = text.length;
  const bad = n > max || (min !== undefined && n < min);
  return (
    <div className="rounded-xl bg-muted/40 dark:bg-card/40 p-3 ring-1 ring-inset ring-border/50">
      <div className="mb-1 flex items-center justify-between gap-2">
        <span className="text-[11px] font-medium text-muted-foreground">
          {label} · <span className={`tabular-nums ${bad ? "text-rose-600 dark:text-rose-300" : ""}`}>{n}/{max}</span>
        </span>
        <CopyButton text={text} />
      </div>
      <p className="text-[13px] leading-relaxed break-words">{text}</p>
    </div>
  );
}

/* JSON-LD reads best with @context / @type / @id first; Google ignores key order. */
const KEY_ORDER = ["@context", "@type", "@id", "name", "url"];
function orderKeys(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(orderKeys);
  if (!v || typeof v !== "object") return v;
  const keys = Object.keys(v as Obj);
  const rank = (k: string) => (KEY_ORDER.includes(k) ? KEY_ORDER.indexOf(k) : KEY_ORDER.length);
  const sorted = [...keys].sort((a, b) => rank(a) - rank(b) || keys.indexOf(a) - keys.indexOf(b));
  return Object.fromEntries(sorted.map((k) => [k, orderKeys((v as Obj)[k])]));
}

/* Light syntax colors for a JSON string: keys, strings, numbers / booleans. */
function JsonCode({ json }: { json: string }) {
  const parts: React.ReactNode[] = [];
  const re = /("(?:\\.|[^"\\])*")(\s*:)?|\b(?:true|false|null)\b|-?\d+(?:\.\d+)?(?:e[+-]?\d+)?/gi;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(json))) {
    if (m.index > last) parts.push(json.slice(last, m.index));
    if (m[1]) {
      parts.push(
        <span key={m.index} className={m[2] ? "text-sky-300" : "text-emerald-300"}>
          {m[1]}
        </span>,
      );
      if (m[2]) parts.push(m[2]);
    } else {
      parts.push(
        <span key={m.index} className="text-amber-300">
          {m[0]}
        </span>,
      );
    }
    last = re.lastIndex;
  }
  parts.push(json.slice(last));
  return <>{parts.map((p, i) => <Fragment key={i}>{p}</Fragment>)}</>;
}

function Reason({ fix }: { fix: FixDetail }) {
  const e = fix.evidence;
  if (fix.type === "TITLE_META") {
    const q = ((e.queries as Obj[]) ?? [])[0];
    if (!q) return null;
    return (
      <p>
        “{str(q.query)}” shows at position {Number(q.position).toFixed(1)} with {fmtPct(Number(q.ctr))} CTR (about {fmtPct(Number(q.expectedCtr))} expected) on{" "}
        {Number(q.impressions).toLocaleString()} impressions in 28 days.
      </p>
    );
  }
  if (fix.type === "SCHEMA") {
    const missing = (e.missing as string[]) ?? [];
    const invalid = (e.invalid as string[]) ?? [];
    return (
      <div className="space-y-1">
        {missing.length > 0 && (
          <p>
            This page has no <span className="font-medium">{missing.join(" or ")}</span> structured data.
          </p>
        )}
        {invalid.length > 0 && <p>Problems: {invalid.join("; ")}.</p>}
      </div>
    );
  }
  const clicksNow = Number(e.clicksNow);
  const clicksPrior = Number(e.clicksPrior);
  return (
    <div className="space-y-1">
      <p>
        Clicks fell {Number(e.dropPct)}% ({clicksPrior} → {clicksNow}) over the last 3 months vs {e.noYearAgoData ? "the 3 months before (no year-ago data)" : "the same months last year"}.
      </p>
      {fix.type === "CHECK_INDEXING" && <p className="font-medium">{str(e.reason)}</p>}
    </div>
  );
}

function Draft({ fix, host }: { fix: FixDetail; host: SeoFixHost }) {
  const d = fix.draft;
  if (fix.type === "TITLE_META") {
    return (
      <>
        <Section title="Now">
          <div className="space-y-1 rounded-xl p-3 text-[13px] ring-1 ring-inset ring-border/50">
            <p>
              <span className="text-muted-foreground">Title: </span>
              {str(fix.current.title) || <em className="text-muted-foreground">none</em>}
            </p>
            <p>
              <span className="text-muted-foreground">Meta: </span>
              {str(fix.current.metaDescription) || <em className="text-muted-foreground">none</em>}
            </p>
          </div>
        </Section>
        <Section title="New (recommended)">
          <Counted label="SEO title" text={str(d.title)} max={60} />
          <Counted label="Meta description" text={str(d.metaDescription)} max={160} min={120} />
          {str(d.why) && <p className="text-[12.5px] text-muted-foreground">{str(d.why)}</p>}
        </Section>
        <Section title="Alternative">
          <Counted label="SEO title" text={str(d.altTitle)} max={60} />
          <Counted label="Meta description" text={str(d.altMetaDescription)} max={160} min={120} />
        </Section>
      </>
    );
  }
  if (fix.type === "SCHEMA") {
    const json = JSON.stringify(orderKeys(d.jsonLd ?? {}), null, 2);
    const block = `<script type="application/ld+json">\n${json}\n</script>`;
    const missing = (d.missingFacts as string[]) ?? [];
    return (
      <Section
        title="JSON-LD"
        right={
          <div className="flex flex-wrap gap-1.5">
            <CopyButton text={block} label="Copy with script tag" />
            <CopyButton text={json} label="Copy JSON" />
            <a className={LINK_BTN} href={`data:application/json;charset=utf-8,${encodeURIComponent(json)}`} download="schema.json">
              <Download className="h-3 w-3" /> .json
            </a>
          </div>
        }
      >
        <div className="overflow-hidden rounded-xl bg-zinc-950 ring-1 ring-inset ring-border/60">
          <div className="border-b border-white/10 px-3 py-1.5 font-mono text-[10.5px] text-zinc-400">application/ld+json</div>
          <pre className="max-h-[360px] overflow-auto px-3 py-2.5 font-mono text-[11.5px] leading-relaxed text-zinc-300 whitespace-pre-wrap [overflow-wrap:anywhere]">
            <JsonCode json={json} />
          </pre>
        </div>
        {str(d.notes) && <p className="text-[12.5px] leading-relaxed text-muted-foreground">{str(d.notes)}</p>}
        {missing.length > 0 && (
          <Note tone="amber">
            <span className="font-medium">Left out (not in the client&apos;s info):</span> {missing.join(", ")}. Add them if you know them.
          </Note>
        )}
      </Section>
    );
  }
  if (fix.type === "REFRESH") {
    const advice: Record<string, string> = {
      "update-published": "Update the published date (over half the content is new).",
      "update-modified": "Add or update the “Last updated” date.",
      keep: "Keep the original date.",
    };
    return (
      <>
        <Section title="Diagnosis">
          <p className="text-[13px] leading-relaxed">{str(d.diagnosis)}</p>
          {d.rewriteInstead === true && <Note tone="amber">Most of this page is out of date. Plan a new page instead of refreshing sections.</Note>}
        </Section>
        <Section title="Changes">
          <ul className="list-disc space-y-1 pl-5 text-[13px] leading-relaxed">
            {((d.changes as string[]) ?? []).map((c, i) => (
              <li key={i}>{c}</li>
            ))}
          </ul>
          <p className="text-[12.5px] text-muted-foreground">Date: {advice[str(d.dateAdvice)] ?? str(d.dateAdvice)}</p>
        </Section>
        <Section
          title="Rewritten sections"
          right={
            // The downloads are a team route.
            host === "team" ? (
            <div className="flex flex-wrap gap-1.5">
              {(["docx", "md", "html"] as const).map((f) => (
                <a key={f} href={`/api/seo-fixes/${fix.id}/download?format=${f}`} className={LINK_BTN}>
                  <Download className="h-3 w-3" /> {f === "docx" ? "Word" : f === "md" ? "Markdown" : "HTML"}
                </a>
              ))}
            </div>
            ) : undefined
          }
        >
          <div className="space-y-3">
            {((d.sections as { heading: string; html: string }[]) ?? []).map((s, i) => (
              <div key={i} className="rounded-xl p-3 ring-1 ring-inset ring-border/50">
                <p className="mb-1 text-[13.5px] font-semibold">{s.heading}</p>
                {/* Draft HTML was sanitized to a small allowlist on download; here show it as text. */}
                <p className="whitespace-pre-line text-[13px] leading-relaxed text-muted-foreground">
                  {s.html.replace(/<\/(p|li|h3)>/g, "\n").replace(/<[^>]+>/g, "").trim()}
                </p>
              </div>
            ))}
          </div>
        </Section>
      </>
    );
  }
  return null;
}

function ResultBlock({ fix }: { fix: FixDetail }) {
  const r = fix.resultFull as { before: Obj; after: Obj; deltaClicks: number; deltaCtr: number; deltaPosition: number } | null;
  if (!r) {
    return <p className="text-[12.5px] text-muted-foreground">Results appear about 5 weeks after the fix was marked done.</p>;
  }
  const tile = (label: string, value: string, good: boolean | null) => (
    <div className="rounded-xl p-3 ring-1 ring-inset ring-border/50">
      <p className="text-[11px] text-muted-foreground">{label}</p>
      <p className={`text-[16px] font-semibold tabular-nums ${good == null ? "" : good ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-300"}`}>{value}</p>
    </div>
  );
  return (
    <div className="grid grid-cols-3 gap-2">
      {tile("Clicks", fmtSigned(r.deltaClicks), r.deltaClicks === 0 ? null : r.deltaClicks > 0)}
      {tile("CTR", `${fmtSigned(r.deltaCtr * 100, 1)} pts`, r.deltaCtr === 0 ? null : r.deltaCtr > 0)}
      {tile("Position", fmtSigned(r.deltaPosition, 1), r.deltaPosition === 0 ? null : r.deltaPosition < 0)}
    </div>
  );
}

function Steps({ steps }: { steps: string[] }) {
  return (
    <ol className="space-y-2.5">
      {steps.map((s, i) => (
        <li key={i} className="flex gap-2.5 text-[13px] leading-relaxed">
          <span className="mt-px grid h-5 w-5 shrink-0 place-items-center rounded-full bg-primary/12 text-[11px] font-semibold tabular-nums text-primary ring-1 ring-inset ring-primary/25">
            {i + 1}
          </span>
          <span>{s}</span>
        </li>
      ))}
    </ol>
  );
}

/*
 * The fix itself: why, now vs new (copy-ready), how to apply, and the actions. `actions` defaults to the
 * team's; the portal passes its own. `readOnly` hides the decision buttons (a team MEMBER in the portal).
 */
export function FixPanel({
  fixId,
  onClose,
  onChanged,
  actions = teamSeoFixActions,
  host = "team",
  readOnly = false,
}: {
  fixId: string | null;
  onClose: () => void;
  onChanged: () => void;
  actions?: SeoFixActions;
  host?: SeoFixHost;
  readOnly?: boolean;
}) {
  const [fix, setFix] = useState<FixDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [skipOpen, setSkipOpen] = useState(false);
  const [regenOpen, setRegenOpen] = useState(false);
  const [note, setNote] = useState("");

  const load = useCallback(async () => {
    if (!fixId) return;
    try {
      setFix(await actions.load(fixId));
    } catch {
      toast.error("Couldn't load the fix. Try again.");
    }
  }, [fixId, actions]);

  useEffect(() => {
    setFix(null);
    setRegenOpen(false);
    setNote("");
    if (!fixId) return;
    setLoading(true);
    load().finally(() => setLoading(false));
  }, [fixId, load]);

  // A regenerate runs in the background; poll until it's done.
  useEffect(() => {
    if (!fix?.regenerating) return;
    const t = setInterval(load, 5000);
    return () => clearInterval(t);
  }, [fix?.regenerating, load]);

  async function act(key: string, fn: () => Promise<{ ok: boolean; message: string }>) {
    setBusy(key);
    try {
      const r = await fn();
      if (r.ok) toast.success(r.message);
      else toast.error(r.message);
      await load();
      onChanged();
      return r.ok;
    } catch {
      toast.error("Something went wrong. Try again.");
      return false;
    } finally {
      setBusy(null);
    }
  }

  const regenerate = actions.regenerate;
  const hasActions = !readOnly && fix && (fix.status === "OPEN" || fix.status === "SKIPPED");

  return (
    <Sheet open={!!fixId} onOpenChange={(o) => !o && onClose()}>
      <SheetContent className="w-full gap-0 p-0 sm:max-w-xl">
        {loading || !fix ? (
          <>
            <SheetTitle className="sr-only">Loading fix</SheetTitle>
            <div className="grid h-40 place-items-center">
              <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
            </div>
          </>
        ) : (
          <>
            <SheetHeader className="gap-2 border-b border-border/50 px-6 pt-6 pb-4 pr-12 text-left">
              <div className="flex flex-wrap items-center gap-2">
                <TypeChip type={fix.type} />
                {fix.gainLabel && (
                  <span className="inline-flex whitespace-nowrap rounded-full bg-muted/70 dark:bg-card/50 px-2 py-0.5 text-[11px] font-medium tabular-nums text-muted-foreground ring-1 ring-inset ring-border/50">
                    {fix.gainLabel}
                  </span>
                )}
              </div>
              <SheetTitle className="text-[17px] leading-snug">{fix.clientName}</SheetTitle>
              <SheetDescription asChild>
                <a href={fix.pageUrl} target="_blank" rel="noreferrer" className="inline-flex w-fit items-center gap-1 break-all text-[12.5px] text-primary hover:underline">
                  {pathOf(fix.pageUrl)} <ExternalLink className="h-3 w-3 shrink-0" />
                </a>
              </SheetDescription>
            </SheetHeader>

            <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-6 py-5">
              {fix.evidence.thinContext === true && (
                <Note tone="amber">Thin client context: this client has little info in its Client Brain. Check the facts before applying.</Note>
              )}

              <Section title="Why">
                <div className="rounded-xl bg-muted/40 dark:bg-card/40 p-3 text-[13px] leading-relaxed ring-1 ring-inset ring-border/50">
                  <Reason fix={fix} />
                </div>
              </Section>

              {fix.regenerating ? (
                <Note tone="sky">
                  <span className="inline-flex items-center gap-1.5">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" /> Regenerating… the new draft appears here in a minute or two.
                  </span>
                </Note>
              ) : (
                <Draft fix={fix} host={host} />
              )}
              {fix.lastRegenerateFailed && !fix.regenerating && <Note tone="rose">The last regenerate didn&apos;t work. Try again.</Note>}

              <Section
                title={`How to apply · ${TYPE_LABEL[fix.type]}`}
                right={
                  fix.type === "SCHEMA" ? (
                    <a
                      href={`https://validator.schema.org/#url=${encodeURIComponent(fix.pageUrl)}`}
                      target="_blank"
                      rel="noreferrer"
                      className={LINK_BTN}
                      title="Reads every schema type on the page (Google's Rich Results Test skips Service)"
                    >
                      Schema Markup Validator <ExternalLink className="h-3 w-3" />
                    </a>
                  ) : undefined
                }
              >
                <Steps steps={fix.steps} />
              </Section>

              {fix.status === "DONE" && (
                <Section title="Result" right={<LiveChip state={fix.liveCheck} />}>
                  <ResultBlock fix={fix} />
                </Section>
              )}
              {fix.status === "SKIPPED" && (
                <p className="text-[12.5px] text-muted-foreground">
                  Skipped: {fix.skipReason ? SKIP_LABEL[fix.skipReason as SeoSkipReason] : ""}
                  {fix.skipNote ? ` · ${fix.skipNote}` : ""}
                </p>
              )}

              {regenOpen && regenerate && fix.status === "OPEN" && (
                <Section title="Regenerate">
                  <div className="space-y-2 rounded-xl p-3 ring-1 ring-inset ring-border/50">
                    <Textarea
                      value={note}
                      onChange={(e) => setNote(e.target.value.slice(0, 300))}
                      placeholder="What should change? e.g. mention 24/7 service (optional)"
                      className="min-h-[64px] text-[13px]"
                      autoFocus
                    />
                    <div className="flex justify-end gap-2">
                      <Button size="sm" variant="ghost" onClick={() => setRegenOpen(false)}>
                        Cancel
                      </Button>
                      <Button
                        size="sm"
                        disabled={busy !== null}
                        onClick={async () => {
                          const ok = await act("regen", () => regenerate(fix.id, note));
                          if (ok) {
                            setRegenOpen(false);
                            setNote("");
                          }
                        }}
                      >
                        {busy === "regen" ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <Sparkles className="mr-1.5 h-3.5 w-3.5" />}
                        Regenerate
                      </Button>
                    </div>
                  </div>
                </Section>
              )}
            </div>

            {hasActions && (
              <div className="flex flex-wrap items-center gap-2 border-t border-border/50 px-6 py-4">
                {fix.status === "OPEN" && (
                  <>
                    <Button className="gap-1.5" disabled={busy !== null || fix.regenerating} onClick={() => act("done", () => actions.markDone(fix.id))}>
                      {busy === "done" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
                      Mark done
                    </Button>
                    <Button variant="outline" className="gap-1.5" disabled={busy !== null} onClick={() => setSkipOpen(true)}>
                      <SkipForward className="h-3.5 w-3.5" /> Skip…
                    </Button>
                    {regenerate && fix.type !== "CHECK_INDEXING" && (
                      <Button
                        variant="ghost"
                        className="ml-auto gap-1.5"
                        disabled={busy !== null || fix.regenerating || regenOpen}
                        onClick={() => setRegenOpen(true)}
                      >
                        <RefreshCw className="h-3.5 w-3.5" /> Regenerate
                      </Button>
                    )}
                  </>
                )}
                {fix.status === "SKIPPED" && (
                  <Button variant="outline" className="gap-1.5" disabled={busy !== null} onClick={() => act("reopen", () => actions.reopen(fix.id))}>
                    <RotateCcw className="h-3.5 w-3.5" /> Reopen
                  </Button>
                )}
              </div>
            )}

            <SkipDialog
              open={skipOpen}
              onOpenChange={setSkipOpen}
              host={host}
              onSkip={async (reason, n) => {
                const ok = await act("skip", () => actions.skip(fix.id, reason, n));
                if (ok) setSkipOpen(false);
                return ok;
              }}
            />
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}
