"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import { formatDistanceToNow } from "date-fns";
import {
  Search,
  Check,
  X,
  Sparkles,
  Loader2,
  RefreshCw,
  ChevronRight,
  Download,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Textarea } from "@/components/ui/textarea";
import {
  listKeywordResearch,
  approveKeywordResearch,
  rejectKeywordResearch,
} from "@/actions/blog-research";
import {
  signalsLabel,
  type ResearchRow,
  type ResearchSummary,
} from "@/lib/blog/research/score";
import { Chip, TONE } from "./shared";
import { ResearchDialog } from "./ResearchDialog";
import { downloadCsv, fileSlug } from "./csv";
import { ClientSelect } from "./ClientSelect";

type Run = Awaited<ReturnType<typeof listKeywordResearch>>[number];
type ClientOpt = { id: string; businessName: string; scheduled?: boolean };

const ALL = "__all";
const TH =
  "p-2.5 text-left text-[10.5px] font-semibold uppercase tracking-wide text-muted-foreground whitespace-nowrap";
const TD = "p-2.5 align-top";
const TIER: Record<ResearchRow["tier"], { label: string; cls: string }> = {
  TIER_1: { label: "Tier 1", cls: TONE.EMERALD },
  TIER_2: { label: "Tier 2", cls: TONE.SKY },
  SKIP: { label: "Skip", cls: TONE.MUTED },
};
const STATUS: Record<Run["status"], { label: string; cls: string }> = {
  PENDING_APPROVAL: { label: "Awaiting approval", cls: TONE.AMBER },
  APPROVED: { label: "Approved", cls: TONE.EMERALD },
  REJECTED: { label: "Rejected", cls: TONE.MUTED },
};

// Tools → Content → Keywords: kw-weakness-finder results, approved here (Step 7).
export function KeywordsView({
  initialRuns,
  clients,
  fixedClientId,
}: {
  initialRuns: Run[];
  clients: ClientOpt[];
  /** Project Content tab: locked to this client (no client filter). */
  fixedClientId?: string;
}) {
  const [runs, setRuns] = useState(initialRuns);
  const [client, setClient] = useState(fixedClientId ?? ALL);
  const [researching, setResearching] = useState(false);
  const [loading, startLoading] = useTransition();

  const refetch = (c = client) =>
    startLoading(async () =>
      setRuns(await listKeywordResearch(c === ALL ? undefined : c)),
    );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        {!fixedClientId && (
          <ClientSelect
            value={client}
            onChange={(v) => {
              setClient(v);
              refetch(v);
            }}
            clients={clients}
            allLabel="All clients"
            className="h-9 w-56"
          />
        )}
        <Button
          variant="outline"
          size="sm"
          className="h-9 gap-1.5 ml-auto"
          disabled={loading}
          onClick={() => refetch()}
        >
          <RefreshCw
            className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`}
          />
          Refresh
        </Button>
        <Button
          size="sm"
          className="h-9 gap-1.5"
          onClick={() => setResearching(true)}
        >
          <Search className="h-3.5 w-3.5" />
          Research keywords
        </Button>
      </div>

      {runs.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-border/60 bg-card/20 px-6 py-14 text-center">
          <span className="mx-auto grid h-12 w-12 place-items-center rounded-2xl bg-sky-500/10 ring-1 ring-inset ring-sky-500/20">
            <Search className="h-5 w-5 text-sky-500 dark:text-sky-400" />
          </span>
          <p className="mt-3 text-[14px] font-semibold">
            No keyword research yet
          </p>
          <p className="mt-1 mx-auto max-w-sm text-[12.5px] text-muted-foreground leading-relaxed">
            Click Research keywords. The agent proposes long-tail keywords,
            MagnetOS scores how easy each one is to rank for, and you approve
            the list before any post is written.
          </p>
        </div>
      ) : (
        runs.map((run) => (
          <RunCard key={run.id} run={run} onChanged={() => refetch()} />
        ))
      )}

      <ResearchDialog
        open={researching}
        onOpenChange={setResearching}
        clients={clients}
        defaultClientId={client === ALL ? null : client}
        onDone={() => refetch()}
      />
    </div>
  );
}

function RunCard({ run, onChanged }: { run: Run; onChanged: () => void }) {
  const rows = [...(run.rows as ResearchRow[])].sort(
    (a, b) => b.score - a.score,
  );
  const summary = run.summary as ResearchSummary;
  const steps = run.steps as {
    task?: string;
    auto?: boolean;
    picked?: string | null;
  } | null;
  const status = steps?.auto
    ? { label: "Blog run (auto-picked)", cls: TONE.SKY }
    : STATUS[run.status];
  const pending = run.status === "PENDING_APPROVAL";
  const [picked, setPicked] = useState<Set<string>>(
    () => new Set(rows.filter((r) => r.tier !== "SKIP").map((r) => r.keyword)),
  );
  const [rejecting, setRejecting] = useState(false);
  const [note, setNote] = useState("");
  const [busy, start] = useTransition();
  const [expanded, setExpanded] = useState(false);

  // kw-weakness-finder table → CSV (one row per candidate, signals split out).
  const downloadRun = () =>
    downloadCsv(
      `keyword-research-${fileSlug(run.clientAccount.businessName)}-${new Date(run.createdAt).toISOString().slice(0, 10)}.csv`,
      [
        [
          "Keyword",
          "Working title",
          "Service",
          "SERP score",
          "Tier",
          "Content angle",
          "Forums",
          "Social",
          "Directories",
          "Weak titles",
          "Small sites",
          "Current rank",
          "AI Overview",
          "People also ask",
          "Top results",
          "Skipped",
        ],
        ...rows.map((r) => [
          r.keyword,
          r.workingTitle,
          r.service ?? "",
          r.score,
          TIER[r.tier].label,
          r.angle,
          r.signals.forum,
          r.signals.social,
          r.signals.directory,
          r.signals.weakTitle,
          r.signals.nonAuth,
          r.currentRank,
          r.aiOverview?.detected ? "Yes" : "",
          r.paa.join(" | "),
          r.serpTop.map((t) => t.domain).join(" | "),
          r.skipped ?? "",
        ]),
      ],
    );

  const toggle = (k: string, on: boolean) =>
    setPicked((s) => {
      const n = new Set(s);
      if (on) n.add(k);
      else n.delete(k);
      return n;
    });

  const approve = () =>
    start(async () => {
      const r = await approveKeywordResearch(run.id, [...picked]);
      if (!r.ok) return void toast.error(r.error);
      toast.success(r.message);
      onChanged();
    });
  const reject = () =>
    start(async () => {
      const r = await rejectKeywordResearch(run.id, note);
      if (!r.ok) return void toast.error(r.error);
      toast.success("Rejected. The next research run follows your note.");
      onChanged();
    });

  return (
    <section className="overflow-hidden rounded-2xl border border-border/60 bg-card">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        aria-expanded={expanded}
        className={`flex w-full flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3 text-left transition-colors hover:bg-muted/30 ${
          expanded ? "border-b border-border/60" : ""
        }`}
      >
        <ChevronRight
          className={`h-4 w-4 shrink-0 text-muted-foreground transition-transform ${expanded ? "rotate-90" : ""}`}
        />
        <p className="text-[14px] font-semibold">
          {run.clientAccount.businessName}
        </p>
        <Chip className={status.cls}>{status.label}</Chip>
        <p className="text-[12px] text-muted-foreground">
          {formatDistanceToNow(new Date(run.createdAt), { addSuffix: true })} ·{" "}
          {run.location}
          {run.seedTopic ? ` · seed: ${run.seedTopic}` : ""}
        </p>
        <p className="ml-auto text-[12px] tabular-nums text-muted-foreground">
          <span className="font-semibold text-emerald-700 dark:text-emerald-300">
            {summary.tier1} Tier 1
          </span>
          {" · "}
          {summary.tier2} Tier 2 · {summary.skip} skip
        </p>
      </button>

      {expanded && (
        <>
          <div className="flex items-start gap-4 border-b border-border/60 px-4 py-3 text-[12.5px]">
            <div className="min-w-0 flex-1 space-y-1">
              {steps?.auto && (
                <p>
                  Written about:{" "}
                  <span className="font-medium">
                    {steps.picked ?? "nothing usable"}
                  </span>
                  <span className="text-muted-foreground">
                    {" "}
                    · the other keywords were added to the tracker
                  </span>
                </p>
              )}
              {summary.top3.length > 0 && (
                <p className="flex items-center gap-1.5">
                  <Sparkles className="h-3.5 w-3.5 shrink-0 text-primary" />
                  Publish first:{" "}
                  <span className="font-medium">{summary.top3.join(", ")}</span>
                </p>
              )}
              {summary.patterns.map((p) => (
                <p key={p} className="pl-5 text-muted-foreground">
                  {p}
                </p>
              ))}
            </div>
            <button
              type="button"
              onClick={downloadRun}
              className="inline-flex shrink-0 items-center gap-1 text-[12px] font-medium text-muted-foreground hover:text-foreground"
            >
              <Download className="h-3.5 w-3.5" /> CSV
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full min-w-[940px] text-[12.5px]">
              <thead>
                <tr>
                  {pending && <th className={`${TH} w-10 pl-4`} />}
                  <th className={`${TH} ${pending ? "" : "pl-4"}`}>Keyword</th>
                  <th className={TH}>Service</th>
                  <th className={`${TH} text-right`}>Score</th>
                  <th className={TH}>Signals</th>
                  <th className={TH}>Angle</th>
                  <th className={`${TH} text-right`}>Rank</th>
                  <th className={TH}>AI Overview</th>
                  <th className={`${TH} pr-4`}>Tier</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.keyword} className="border-t border-border/50">
                    {pending && (
                      <td className={`${TD} pl-4`}>
                        <Checkbox
                          disabled={r.tier === "SKIP"}
                          checked={picked.has(r.keyword)}
                          onCheckedChange={(v) => toggle(r.keyword, v === true)}
                          aria-label={`Approve ${r.keyword}`}
                        />
                      </td>
                    )}
                    <td
                      className={`${TD} max-w-[360px] ${pending ? "" : "pl-4"}`}
                    >
                      <p className="font-medium">{r.keyword}</p>
                      <p className="text-[11.5px] text-muted-foreground">
                        {r.workingTitle}
                      </p>
                      {r.skipped && (
                        <p className="text-[11.5px] text-rose-600 dark:text-rose-400">
                          {r.skipped}
                        </p>
                      )}
                    </td>
                    <td className={`${TD} max-w-[180px] text-muted-foreground`}>
                      {r.service ?? "—"}
                    </td>
                    <td
                      className={`${TD} text-right font-semibold tabular-nums`}
                    >
                      {r.score}
                    </td>
                    <td
                      className={`${TD} whitespace-nowrap font-mono text-[11.5px] text-muted-foreground`}
                    >
                      {signalsLabel(r.signals)}
                    </td>
                    <td className={`${TD} whitespace-nowrap`}>
                      {r.angle ?? "—"}
                    </td>
                    <td
                      className={`${TD} text-right tabular-nums text-muted-foreground`}
                    >
                      {r.currentRank ?? "—"}
                    </td>
                    <td className={`${TD} text-muted-foreground`}>
                      {r.aiOverview?.detected ? "Yes" : "—"}
                    </td>
                    <td className={`${TD} pr-4`}>
                      <Chip className={TIER[r.tier].cls}>
                        {TIER[r.tier].label}
                      </Chip>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {run.notes && (
            <p className="whitespace-pre-wrap border-t border-border/60 px-4 py-3 text-[12px] text-muted-foreground">
              {run.notes}
            </p>
          )}
          {run.status === "REJECTED" && run.rejectNote && (
            <p className="border-t border-border/60 px-4 py-3 text-[12px]">
              Rejected: {run.rejectNote}
            </p>
          )}
          {steps?.task && (
            <p className="border-t border-border/60 px-4 py-3 text-[12px] text-muted-foreground">
              Task: {steps.task}
            </p>
          )}

          {pending && (
            <footer className="space-y-3 border-t border-border/60 bg-card/60 px-4 py-3">
              {rejecting && (
                <Textarea
                  rows={2}
                  placeholder="What should the next research focus on?"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                />
              )}
              <div className="flex flex-wrap items-center justify-end gap-2">
                <p className="mr-auto text-[12px] text-muted-foreground">
                  Tier 1 keywords go to the writing queue. Tier 2 are kept in
                  the tracker as entity stack ideas.
                </p>
                {rejecting ? (
                  <>
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={busy}
                      onClick={() => setRejecting(false)}
                    >
                      Cancel
                    </Button>
                    <Button
                      variant="destructive"
                      size="sm"
                      disabled={busy}
                      onClick={reject}
                      className="gap-1.5"
                    >
                      <X className="h-3.5 w-3.5" />
                      Reject list
                    </Button>
                  </>
                ) : (
                  <>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={busy}
                      onClick={() => setRejecting(true)}
                    >
                      Reject
                    </Button>
                    <Button
                      size="sm"
                      disabled={busy || picked.size === 0}
                      onClick={approve}
                      className="gap-1.5"
                    >
                      {busy ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Check className="h-3.5 w-3.5" />
                      )}
                      Approve {picked.size}
                    </Button>
                  </>
                )}
              </div>
            </footer>
          )}
        </>
      )}
    </section>
  );
}
