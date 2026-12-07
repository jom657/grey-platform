import Link from "next/link";
import type { ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";
import { summaryTotals, type SummaryColumn } from "@/lib/projects/subproject-summary";

// The sub-project overview shared by the team project page (/projects/[id]) and the portal project
// page (/portal/projects/[clientId]). Each row is a link to that sub-project's board; its bar is the
// board in miniature: one segment per column, in the column's own colour, sized by its tasks.

export function SubprojectOverviewList({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <ul
      aria-label="Sub-projects"
      className={cn("divide-y divide-border/60 overflow-hidden rounded-2xl border border-border/60 bg-card", className)}
    >
      {children}
    </ul>
  );
}

export type SubprojectOverviewRowProps = {
  name: string;
  href: string;
  columns: SummaryColumn[];
  overdue?: number;
  description?: string | null;
  /** Small extras after the name (a department, members, "Not on report"). */
  meta?: ReactNode;
  /** An options button; it sits above the row link so it stays its own control. */
  menu?: ReactNode;
};

export function SubprojectOverviewRow({ name, href, columns, overdue = 0, description, meta, menu }: SubprojectOverviewRowProps) {
  const t = summaryTotals(columns);
  return (
    <li className="group relative transition-colors hover:bg-muted/40 focus-within:bg-muted/40">
      <div className="flex items-start gap-3 px-4 py-4 sm:px-5">
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1">
            {/* The stretched link: its ::after covers the row, so the whole row opens the board. */}
            <Link
              href={href}
              className="min-w-0 truncate rounded-sm text-[15px] font-semibold tracking-tight text-foreground outline-none after:absolute after:inset-0 after:content-[''] focus-visible:ring-2 focus-visible:ring-primary/60 focus-visible:ring-offset-2 focus-visible:ring-offset-card"
            >
              {name}
            </Link>
            {meta}
          </div>
          {description && <p className="mt-0.5 line-clamp-1 text-[13px] text-muted-foreground">{description}</p>}

          <ColumnBar columns={columns} total={t.total} />

          <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[12.5px] text-muted-foreground">
            {t.total === 0 ? (
              <span>No tasks yet</span>
            ) : (
              columns.map((c) => (
                <span key={c.id} className="inline-flex items-center gap-1.5 tabular-nums">
                  <span aria-hidden className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: c.color }} />
                  <span className="max-w-[12rem] truncate">{c.name}</span>
                  <span className="font-medium text-foreground">{c.count}</span>
                </span>
              ))
            )}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1 sm:gap-2">
          <dl className="hidden items-center gap-5 text-right sm:flex">
            <Figure label="Open" value={t.open} />
            {/* Always present (muted at 0) so every row's bar has the same length. */}
            <Figure label="Overdue" value={overdue} tone={overdue > 0 ? "danger" : "quiet"} />
            <Figure label="Done" value={t.total ? `${t.pct}%` : "–"} />
          </dl>
          {menu && <div className="relative z-10">{menu}</div>}
          <ChevronRight
            aria-hidden
            className="h-4 w-4 text-muted-foreground/60 transition-transform group-hover:translate-x-0.5 group-hover:text-foreground"
          />
        </div>
      </div>
      {/* Phone: the figures move under the bar, in one line. */}
      {(t.total > 0 || overdue > 0) && (
        <p className="-mt-2 px-4 pb-4 text-[12.5px] text-muted-foreground tabular-nums sm:hidden">
          {t.open} open
          {overdue > 0 && <span className="text-destructive">, {overdue} overdue</span>}, {t.pct}% done
        </p>
      )}
    </li>
  );
}

function Figure({ label, value, tone }: { label: string; value: number | string; tone?: "danger" | "quiet" }) {
  return (
    // dt comes first in the markup (valid <dl>); flex-col-reverse puts the figure on top.
    <div className="flex min-w-[3.25rem] flex-col-reverse">
      <dt className="mt-1 text-[11.5px] text-muted-foreground">{label}</dt>
      <dd
        className={cn(
          "text-[17px] font-semibold leading-none tabular-nums",
          tone === "danger" ? "text-destructive" : tone === "quiet" ? "text-muted-foreground/60" : "text-foreground",
        )}
      >
        {value}
      </dd>
    </div>
  );
}

/** The board in miniature. Empty boards show the bare track. */
function ColumnBar({ columns, total }: { columns: SummaryColumn[]; total: number }) {
  const label =
    total === 0
      ? "No tasks yet"
      : columns.map((c) => `${c.name}: ${c.count}`).join(", ");
  return (
    <div role="img" aria-label={label} className="mt-3 flex h-2 w-full gap-0.5 overflow-hidden rounded-full bg-muted">
      {total > 0 &&
        columns
          .filter((c) => c.count > 0)
          .map((c) => (
            <span
              key={c.id}
              className={cn("h-full first:rounded-l-full last:rounded-r-full", !c.isDone && "opacity-80")}
              style={{ width: `${(c.count / total) * 100}%`, backgroundColor: c.color }}
            />
          ))}
    </div>
  );
}
