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
  header?: ReactNode;
  /** A second line under an empty tab's text, e.g. a known limitation. */
  emptyHint?: string;
  children: ReactNode;
};

const EMPTY_TEXT: Partial<Record<ToolTab, string>> = {
  review: "Nothing waiting for review.",
  history: "Nothing published yet.",
};

export function ToolPageShell({ title, tab, counts, automationOff, header, emptyHint, children }: Props) {
  const tabs: { key: ToolTab; label: string; count: number }[] = [];
  if (counts.review !== null) tabs.push({ key: "review", label: "To review", count: counts.review });
  tabs.push({ key: "clients", label: "Clients", count: counts.clients });
  tabs.push({ key: "history", label: "History", count: counts.history });

  return (
    <div className="space-y-5">
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold text-foreground">{title}</h1>
        {automationOff ? (
          <p className="text-sm text-muted-foreground">Automatic runs are off for your plan.</p>
        ) : null}
      </div>
      {header}
      <nav aria-label={`${title} sections`} className="flex gap-1 border-b border-border">
        {tabs.map((t) => (
          <Link
            key={t.key}
            href={`?tab=${t.key}`}
            aria-current={t.key === tab ? "page" : undefined}
            className={cn(
              "-mb-px border-b-2 px-3 py-2 text-sm font-medium transition-colors",
              t.key === tab
                ? "border-primary text-foreground"
                : "border-transparent text-muted-foreground hover:text-foreground"
            )}
          >
            {t.label} <span className="text-xs text-muted-foreground">{t.count}</span>
          </Link>
        ))}
      </nav>
      {EMPTY_TEXT[tab] && (counts[tab] ?? 0) === 0 ? (
        <div className="space-y-1 rounded-lg border border-border bg-card p-6">
          <p className="text-sm text-muted-foreground">{EMPTY_TEXT[tab]}</p>
          {emptyHint ? <p className="text-sm text-muted-foreground">{emptyHint}</p> : null}
        </div>
      ) : (
        children
      )}
    </div>
  );
}
