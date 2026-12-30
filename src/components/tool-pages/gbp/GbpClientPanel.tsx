"use client";

// A client's row on the Business Profile page, opened: what is still missing, what happens to a new
// review at each star rating, the post schedule and the newest reviews.
import { useState } from "react";
import Link from "next/link";
import { ChevronDown, Settings, Star } from "lucide-react";
import { Button } from "@/components/ui/button";
import { replyOutcome, type ReplyOutcome } from "@/lib/gbp/reply-rule";
import type { GbpClientInsight, GbpRecentReview } from "@/lib/tool-pages/gbp-insights";
import type { ToolClientRow } from "@/lib/tool-pages/types";
import { cn } from "@/lib/utils";
import { OpenedRow, StateDot } from "../opened-row";
import { SetupSteps, type SetupStep } from "../SetupSteps";
import { formatRunTime } from "../ToolClientsTable";

const RATINGS = [1, 2, 3, 4, 5];
const stars = (n: number) => `${n} star${n === 1 ? "" : "s"}`;

/** Where the row's Fix link points: the client's Setup tab while no profile is linked, else the agency's accounts. */
function GbpSetup({ fixHref, canWrite }: { fixHref: string; canWrite: boolean }) {
  const linked = fixHref.startsWith("/portal/settings");
  const action = (label: string) => <Button asChild size="sm" variant="outline"><Link href={fixHref}>{label}</Link></Button>;
  const steps: SetupStep[] = [
    {
      key: "profile",
      done: linked,
      text: linked ? "Business Profile picked" : "Pick the client's Business Profile",
      hint: "On the client's Setup tab.",
      action: action("Open setup"),
    },
    // Whether the login works is only known once a profile is picked.
    ...(linked
      ? [{ key: "login", done: false, text: "Connect a Google login that manages it", hint: "The login needs manager access to the profile.", action: action("Connect") }]
      : []),
  ];
  return <SetupSteps steps={steps} before="reviews can come in" canWrite={canWrite} />;
}

const STEPS: Record<ReplyOutcome, string[]> = {
  post: ["A reply is written", "It goes on Google by itself"],
  draft: ["A reply is written", "It waits in To review until you approve it"],
  hand: ["No reply is written. Answer the review yourself, or turn on drafts in Settings"],
};

function ReplyPath({ insight, on }: { insight: GbpClientInsight; on: boolean }) {
  const [picked, setPicked] = useState(5);
  const { rule } = insight;
  const byHand = rule.replyMode === "MANUAL";
  const outcome = replyOutcome(picked, rule);
  const steps = [
    insight.monitored ? "The review is read within about 15 minutes" : "The review is read when you press Run now",
    ...STEPS[outcome],
  ];
  const someAuto = RATINGS.some((n) => replyOutcome(n, rule) === "post");
  return (
    <section className="space-y-4">
      <h3 className="text-base font-semibold text-foreground">
        {byHand ? "What happens to a new review" : `What happens to a new ${picked}-star review`}{on ? "" : " once this is on"}
      </h3>
      {byHand ? null : (
        <div className="space-y-2">
          <div role="group" aria-label="Star rating" className="flex max-w-md gap-2">
            {RATINGS.map((n) => {
              const auto = replyOutcome(n, rule) === "post";
              return (
                <button
                  key={n}
                  type="button"
                  aria-pressed={picked === n}
                  aria-label={`${stars(n)}: ${auto ? "posted by itself" : "you approve"}`}
                  onClick={() => setPicked(n)}
                  className={cn(
                    "inline-flex h-10 flex-1 items-center justify-center gap-1 rounded-lg text-sm font-semibold tabular-nums outline-none ring-offset-2 ring-offset-background transition-shadow focus-visible:ring-2 focus-visible:ring-ring",
                    auto ? "bg-foreground text-background" : "border border-foreground/25 text-foreground",
                    picked === n ? "ring-2 ring-foreground" : "hover:ring-2 hover:ring-border",
                  )}
                >
                  {n}<Star aria-hidden className="size-3.5 fill-current" />
                </button>
              );
            })}
          </div>
          <p aria-hidden className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
            {someAuto ? <span className="inline-flex items-center gap-1.5"><span className="size-2.5 rounded-[3px] bg-foreground" />Posted by itself</span> : null}
            <span className="inline-flex items-center gap-1.5"><span className="size-2.5 rounded-[3px] border border-foreground/40" />You approve</span>
          </p>
        </div>
      )}
      <ol key={outcome} className="an-view-in space-y-0">
        {steps.map((s, i) => (
          <li key={s} className="relative flex gap-3 pb-4 text-sm text-foreground last:pb-0">
            {i < steps.length - 1 ? <span aria-hidden className="absolute left-[5px] top-4 h-full w-px bg-border" /> : null}
            <span aria-hidden className={cn("relative mt-[5px] size-[11px] shrink-0 rounded-full border-2", i === steps.length - 1 && outcome === "post" ? "border-good bg-good" : "border-foreground/40 bg-background")} />
            <span className="max-w-[58ch]">{s}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}

function Review({ r }: { r: GbpRecentReview }) {
  const [open, setOpen] = useState(false);
  const has = !!(r.comment || r.reply);
  const head = (
    <>
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-2">
          <span className="truncate text-sm font-medium text-foreground">{r.reviewer || "A Google user"}</span>
          <span className="inline-flex shrink-0 items-center gap-0.5 text-xs tabular-nums text-foreground">
            <span className="sr-only">{stars(r.stars)}</span>
            <span aria-hidden>{r.stars}</span><Star aria-hidden className="size-3 fill-amber-400 text-amber-400" />
          </span>
        </span>
        <span className="block text-xs text-muted-foreground">{formatRunTime(r.at)}</span>
      </span>
      {r.state === "replied" ? <StateDot tone="good" className="mt-0.5">Replied</StateDot> : null}
      {r.state === "drafted" ? <StateDot tone="warn" className="mt-0.5">To approve</StateDot> : null}
      {r.state === "none" ? <StateDot tone="none" className="mt-0.5">No reply</StateDot> : null}
      {has ? <ChevronDown aria-hidden className={cn("mt-0.5 size-4 shrink-0 text-muted-foreground transition-transform duration-200 motion-reduce:transition-none", open && "rotate-180")} /> : null}
    </>
  );
  const line = "flex w-full items-start gap-3 rounded-lg px-2 py-2 text-left";
  return (
    <li>
      {has ? (
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className={cn(line, "outline-none transition-colors hover:bg-foreground/5 focus-visible:ring-2 focus-visible:ring-ring")}>{head}</button>
      ) : (
        <div className={line}>{head}</div>
      )}
      {open ? (
        <div className="an-view-in space-y-2 px-2 pb-3 text-sm leading-relaxed">
          <p className="whitespace-pre-wrap break-words text-foreground">{r.comment ?? <span className="text-muted-foreground">Only a rating, no text.</span>}</p>
          {r.reply ? (
            <div className="rounded-2xl rounded-tl-md border border-border bg-card px-3 py-2 text-foreground">
              <span className="block text-xs text-muted-foreground">{r.state === "drafted" ? "Draft reply" : "Reply"}</span>
              <span className="whitespace-pre-wrap break-words">{r.reply}</span>
            </div>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}

export function GbpClientPanel({ row, insight, canWrite, onSettings }: {
  row: ToolClientRow;
  insight: GbpClientInsight;
  canWrite: boolean;
  onSettings: () => void;
}) {
  const on = row.status === "on" || row.status === "problem";
  const { posts } = insight;
  return (
    <OpenedRow
      aside={
        <section className="space-y-3">
          <h3 className="text-base font-semibold text-foreground">Newest reviews</h3>
          {insight.recent.length === 0 ? (
            <p className="text-sm text-muted-foreground">{row.status === "setup" ? "Reviews show here once the profile is connected." : "No reviews read in the last 6 months."}</p>
          ) : (
            <ul className="-mx-2">{insight.recent.map((r) => <Review key={r.id} r={r} />)}</ul>
          )}
          {insight.waiting > 0 ? (
            <Button asChild size="sm" variant="outline"><Link href="/portal/tools/gbp?tab=review">Open To review</Link></Button>
          ) : null}
        </section>
      }
    >
      {row.status === "setup" && row.fixHref ? <GbpSetup fixHref={row.fixHref} canWrite={canWrite} /> : null}
      <ReplyPath insight={insight} on={on} />
      <section className="space-y-1">
        <h3 className="text-base font-semibold text-foreground">Posts</h3>
        <p className="max-w-[62ch] text-sm text-muted-foreground">
          {posts.on
            ? `A new post is written ${posts.cadence}. ${posts.approve ? "It waits in To review until you approve it." : "It goes on Google by itself."}`
            : "No posts are written for this client."}
          {row.next ? ` Next post: ${formatRunTime(row.next)}.` : ""}
        </p>
      </section>
      <Button size="sm" variant="outline" onClick={onSettings}><Settings aria-hidden />{canWrite ? "Change settings" : "See settings"}</Button>
    </OpenedRow>
  );
}
