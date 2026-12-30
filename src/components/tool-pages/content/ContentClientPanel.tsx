"use client";

// A client's row on the Content page, opened: what is still missing, what gets written next and in which
// order, and the newest posts. A post opens in the shared post panel, an idea list in Choose ideas.
import Link from "next/link";
import { ExternalLink, ListChecks, Settings } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { ContentClientInsight } from "@/lib/tool-pages/content-insights";
import type { ToolClientRow } from "@/lib/tool-pages/types";
import { OpenedRow, StateDot } from "../opened-row";
import { SetupSteps, type SetupStep } from "../SetupSteps";
import { formatRunTime } from "../ToolClientsTable";

const NEEDS: { key: ContentClientInsight["missing"][number]; done: string; todo: string; hint: string }[] = [
  { key: "AI_CONTEXT", done: "Business described", todo: "Describe the business", hint: "The writer reads it before every post." },
  { key: "WEBSITE", done: "Website added", todo: "Add the client's website", hint: "Posts are written for this site." },
  { key: "SERVICES", done: "Services listed", todo: "List the client's services", hint: "Topics are picked from them." },
];

function UpNext({ row, insight, canWrite, onIdeas }: { row: ToolClientRow; insight: ContentClientInsight; canWrite: boolean; onIdeas: (id: string) => void }) {
  const { topics, queued, ideasId, approveTopics, approvePosts } = insight;
  const when = row.next ? formatRunTime(row.next) : "On the next run";
  return (
    <section className="space-y-3">
      <h3 className="text-base font-semibold text-foreground">What gets written next</h3>
      {topics.length > 0 ? (
        <ol className="overflow-hidden rounded-xl border border-border bg-card">
          {topics.map((t, i) => (
            <li key={t.id} className={i === 0 ? "bg-foreground px-4 py-3 text-background" : "border-t border-border px-4 py-2.5 text-foreground"}>
              {i === 0 ? <span className="block text-xs opacity-75">{row.status === "setup" ? "First, once setup is done" : when}</span> : null}
              <span className={i === 0 ? "block break-words text-base font-semibold" : "block break-words text-sm font-medium"}>{t.topic}</span>
              {t.keyword ? <span className={i === 0 ? "block break-words text-sm opacity-75" : "block break-words text-xs text-muted-foreground"}>For the search &ldquo;{t.keyword}&rdquo;</span> : null}
            </li>
          ))}
          {queued > topics.length ? <li className="border-t border-border px-4 py-2.5 text-sm text-muted-foreground">and {queued - topics.length} more</li> : null}
        </ol>
      ) : (
        <div className="space-y-1 rounded-xl border border-border bg-card px-4 py-3">
          {row.status === "setup" ? null : <span className="block text-xs text-muted-foreground">{when}</span>}
          <p className="max-w-[58ch] text-sm font-medium text-foreground">
            {ideasId
              ? "New ideas are ready. Choose the ones to write."
              : approveTopics
                ? "Ideas are researched, then wait for you to choose."
                : "The writer finds a topic people search for and writes about it."}
          </p>
          {ideasId ? null : <p className="text-sm text-muted-foreground">To pick the topic yourself, add one in Settings.</p>}
        </div>
      )}
      {ideasId ? (
        <Button size="sm" variant={topics.length === 0 ? "default" : "outline"} onClick={() => onIdeas(ideasId)}>
          <ListChecks aria-hidden />{canWrite ? "Choose ideas" : "See ideas"}
        </Button>
      ) : null}
      <p className="max-w-[62ch] text-sm text-muted-foreground">
        {approvePosts ? "Each draft waits in To review until you approve it." : "Finished posts are published without waiting for approval."}
      </p>
    </section>
  );
}

export function ContentClientPanel({ row, insight, canWrite, onSettings, onPost, onIdeas }: {
  row: ToolClientRow;
  insight: ContentClientInsight;
  canWrite: boolean;
  onSettings: () => void;
  onPost: (id: string) => void;
  onIdeas: (id: string) => void;
}) {
  const steps: SetupStep[] = NEEDS.map((n) => {
    const done = !insight.missing.includes(n.key);
    return {
      key: n.key,
      done,
      text: done ? n.done : n.todo,
      hint: n.hint,
      action: row.fixHref ? <Button asChild size="sm" variant="outline"><Link href={row.fixHref}>Open setup</Link></Button> : undefined,
    };
  });
  return (
    <OpenedRow
      aside={
        <section className="space-y-3">
          <h3 className="text-base font-semibold text-foreground">Newest posts</h3>
          {insight.recent.length === 0 ? (
            <p className="text-sm text-muted-foreground">No posts in the last 12 weeks.</p>
          ) : (
            <ul className="-mx-2">
              {insight.recent.map((p) => (
                <li key={p.id} className="flex items-start gap-1">
                  <button
                    type="button"
                    onClick={() => onPost(p.id)}
                    className="min-w-0 flex-1 rounded-lg px-2 py-2 text-left outline-none transition-colors hover:bg-foreground/5 focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <span className="line-clamp-2 break-words text-sm font-medium text-foreground">{p.title}</span>
                    <span className="mt-0.5 flex flex-wrap items-center gap-x-3 text-xs text-muted-foreground">
                      <StateDot tone={p.tone}>{p.status}</StateDot>
                      {formatRunTime(p.at)}
                    </span>
                  </button>
                  {p.url ? (
                    <Button asChild size="icon-sm" variant="ghost" className="mt-1.5">
                      <a href={p.url} target="_blank" rel="noopener noreferrer" aria-label={`See "${p.title}" on the website`}><ExternalLink aria-hidden /></a>
                    </Button>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </section>
      }
    >
      {insight.missing.length > 0 ? <SetupSteps steps={steps} before="posts can be written" canWrite={canWrite} /> : null}
      <UpNext row={row} insight={insight} canWrite={canWrite} onIdeas={onIdeas} />
      <Button size="sm" variant="outline" onClick={onSettings}><Settings aria-hidden />{canWrite ? "Change settings" : "See settings"}</Button>
    </OpenedRow>
  );
}
