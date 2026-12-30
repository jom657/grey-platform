"use client";

// A client's row, opened: the setup steps still missing, the replies a new message lead gets in the
// order they go out, and the newest leads.
import { useState } from "react";
import Link from "next/link";
import { ArrowUpRight, MessageSquare, Phone, Settings } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { LsaClientInsight, LsaReplyFlow } from "@/lib/tool-pages/lsa-insights";
import type { ToolStatus } from "@/lib/tool-pages/types";
import { cn } from "@/lib/utils";
import { OpenedRow } from "../opened-row";
import { SetupSteps, type SetupStep } from "../SetupSteps";
import { formatRunTime } from "../ToolClientsTable";

/** 90 is "1.5 hours", 1440 is "1 day". */
export function delayText(minutes: number): string {
  const round = (n: number) => Math.round(n * 10) / 10;
  const say = (n: number, unit: string) => `${n} ${unit}${n === 1 ? "" : "s"}`;
  if (minutes < 60) return say(Math.max(1, Math.round(minutes)), "minute");
  if (minutes < 1440) return say(round(minutes / 60), "hour");
  return say(round(minutes / 1440), "day");
}

function LsaSetup({ setup, canWrite, onSettings }: { setup: LsaClientInsight["setup"]; canWrite: boolean; onSettings: () => void }) {
  const steps: SetupStep[] = [
    {
      key: "login",
      done: setup.login,
      text: setup.login ? "Google Ads login connected" : "Connect a Google Ads login",
      hint: "The client's Local Services Ads account must be under that login.",
      action: <Button asChild size="sm" variant="outline"><Link href="/portal/settings?tab=accounts">Connect</Link></Button>,
    },
    ...(setup.link === null
      ? []
      : [{
          key: "link",
          done: setup.link,
          text: setup.link ? "Link request accepted" : "Get the link request accepted",
          hint: "The client accepts it in their own Google Ads account.",
        }]),
    {
      key: "settings",
      done: setup.settings,
      text: setup.settings ? "Reply written" : "Write this client's reply",
      hint: "New message leads get it once auto-reply is on.",
      action: <Button size="sm" variant="outline" onClick={onSettings}>Write reply</Button>,
    },
  ];
  return <SetupSteps steps={steps} before="replies can go out" canWrite={canWrite} />;
}

type Case = "initial" | "afterHours" | "noPhone";
const CASE_LABEL: Record<Case, string> = { initial: "Normal", afterHours: "After hours", noPhone: "No phone number" };

function ReplyFlow({ flow, on }: { flow: LsaReplyFlow; on: boolean }) {
  const [picked, setPicked] = useState<Case>("initial");
  const cases = (Object.keys(CASE_LABEL) as Case[]).filter((c) => flow[c]);
  const steps = [
    { when: "Within about 10 minutes", text: flow[picked] ?? flow.initial },
    ...flow.followups.map((f) => ({ when: `${delayText(f.delayMinutes)} later`, text: f.template })),
  ];
  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-base font-semibold text-foreground">
          {on ? "What a new message lead gets" : "What a new message lead gets once auto-reply is on"}
        </h3>
        {cases.length > 1 ? (
          <div role="group" aria-label="First reply for" className="flex flex-wrap gap-1">
            {cases.map((c) => (
              <button
                key={c}
                type="button"
                aria-pressed={picked === c}
                onClick={() => setPicked(c)}
                className={cn(
                  "h-7 rounded-full px-2.5 text-xs font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
                  picked === c ? "bg-foreground text-background" : "text-muted-foreground hover:text-foreground",
                )}
              >
                {CASE_LABEL[c]}
              </button>
            ))}
          </div>
        ) : null}
      </div>
      <ol className="space-y-3">
        {steps.map((s, i) => (
          <li key={i} className="flex flex-col items-start gap-1">
            <span className="text-xs text-muted-foreground">{s.when}</span>
            <p
              key={i === 0 ? picked : undefined}
              className={cn(
                "max-w-[62ch] whitespace-pre-wrap break-words rounded-2xl rounded-tl-md px-4 py-2.5 text-sm leading-relaxed",
                i === 0 ? "an-view-in" : "",
                on ? "bg-foreground text-background" : "border border-border bg-card text-foreground",
              )}
            >
              {s.text}
            </p>
          </li>
        ))}
      </ol>
      <p className="max-w-[62ch] text-sm text-muted-foreground">
        The first reply is adjusted slightly to what the customer wrote.
        {flow.followups.length > 0 ? " Follow-ups stop when they answer." : " No follow-ups are set."}
      </p>
    </section>
  );
}

function RecentLeads({ id, leads, total }: { id: string; leads: LsaClientInsight["recent"]; total: number }) {
  const base = `/portal/tools/lsa/${id}`;
  return (
    <section className="min-w-0 space-y-3">
      <h3 className="text-base font-semibold text-foreground">Latest leads</h3>
      {leads.length === 0 ? (
        <p className="text-sm text-muted-foreground">No leads in the last 30 days.</p>
      ) : (
        <ul className="-mx-2">
          {leads.map((l) => {
            const Icon = l.kind === "call" ? Phone : MessageSquare;
            return (
              <li key={l.id}>
                <Link
                  href={`${base}/leads/${l.id}`}
                  className="flex items-start gap-3 rounded-lg px-2 py-2 outline-none transition-colors hover:bg-foreground/5 focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <Icon aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium text-foreground">{l.title}</span>
                    <span className="block text-xs text-muted-foreground">
                      <span className="sr-only">{l.kind === "call" ? "Call, " : l.kind === "message" ? "Message, " : ""}</span>
                      {formatRunTime(l.at)}
                    </span>
                  </span>
                  {l.waiting ? (
                    <span className="mt-0.5 inline-flex shrink-0 items-center gap-1.5 text-xs text-foreground">
                      <span aria-hidden className="size-1.5 rounded-full bg-warn" />Waiting
                    </span>
                  ) : null}
                </Link>
              </li>
            );
          })}
        </ul>
      )}
      <Button asChild size="sm" variant="outline">
        <Link href={base}>{total > leads.length ? "Open all leads" : "Open leads"}<ArrowUpRight aria-hidden /></Link>
      </Button>
    </section>
  );
}

export function LsaClientPanel({ id, status, insight, canWrite, onSettings }: {
  /** The LSA customer id. */
  id: string;
  status: ToolStatus;
  insight: LsaClientInsight;
  canWrite: boolean;
  onSettings: () => void;
}) {
  const { setup, flow } = insight;
  const missing = !setup.login || setup.link === false || !setup.settings;
  return (
    <OpenedRow aside={<RecentLeads id={id} leads={insight.recent} total={insight.leads} />}>
        {missing ? <LsaSetup setup={setup} canWrite={canWrite} onSettings={onSettings} /> : null}
        {flow ? (
          <div className="space-y-3">
            <ReplyFlow flow={flow} on={status === "on"} />
            <Button size="sm" variant="outline" onClick={onSettings}><Settings aria-hidden />{canWrite ? "Change replies" : "See settings"}</Button>
          </div>
        ) : null}
    </OpenedRow>
  );
}
