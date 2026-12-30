import Link from "next/link";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import type { ToolTab } from "@/lib/tool-pages/types";

type Props = {
  title: string;
  tab: ToolTab;
  /** A null review count hides the "To review" tab. */
  counts: { review: number | null; clients: number; history: number };
  automationOff?: boolean;
  /** What the tool does, under the title. */
  description?: ReactNode;
  /** The page's main button, beside the title. */
  action?: ReactNode;
  /** A page's own text for an empty tab, in place of the default. */
  emptyText?: Partial<Record<ToolTab, string>>;
  /** A second line under an empty tab's text, e.g. a known limitation. */
  emptyHint?: string;
  children: ReactNode;
};

const EMPTY_TEXT: Partial<Record<ToolTab, string>> = {
  review: "Nothing waiting for review.",
  history: "Nothing published yet.",
};

export function ToolPageShell({ title, tab, counts, automationOff, description, action, emptyText, emptyHint, children }: Props) {
  const empty = emptyText?.[tab] ?? EMPTY_TEXT[tab];
  const tabs: { key: ToolTab; label: string; count: number }[] = [];
  if (counts.review !== null) tabs.push({ key: "review", label: "To review", count: counts.review });
  tabs.push({ key: "clients", label: "Clients", count: counts.clients });
  tabs.push({ key: "history", label: "History", count: counts.history });

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <div className="min-w-0 space-y-1">
          <h1 className="text-2xl font-semibold tracking-tight text-foreground">{title}</h1>
          {description ? <p className="max-w-[70ch] text-sm text-muted-foreground">{description}</p> : null}
          {automationOff ? <p className="text-sm text-muted-foreground">Automatic runs are off for your plan.</p> : null}
        </div>
        {action}
      </div>
      <nav aria-label={`${title} sections`} className="flex gap-1 border-b border-border">
        {tabs.map((t) => (
          <Link
            key={t.key}
            href={`?tab=${t.key}`}
            aria-current={t.key === tab ? "page" : undefined}
            className={cn(
              "-mb-px inline-flex items-center gap-2 border-b-2 px-3 py-2 text-sm font-medium outline-none transition-colors focus-visible:rounded-md focus-visible:ring-2 focus-visible:ring-ring",
              t.key === tab
                ? "border-primary text-foreground"
                : "border-transparent text-muted-foreground hover:text-foreground"
            )}
          >
            {t.label}
            <span
              className={cn(
                "rounded-full px-1.5 text-xs tabular-nums",
                t.key === "review" && t.count > 0 ? "bg-foreground text-background" : "bg-muted text-muted-foreground",
              )}
            >
              {t.count}
            </span>
          </Link>
        ))}
      </nav>
      {empty && (counts[tab] ?? 0) === 0 ? (
        <div className="space-y-1 rounded-lg border border-border bg-card p-6">
          <p className="text-sm text-muted-foreground">{empty}</p>
          {emptyHint ? <p className="text-sm text-muted-foreground">{emptyHint}</p> : null}
        </div>
      ) : (
        children
      )}
    </div>
  );
}
