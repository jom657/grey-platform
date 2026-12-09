// The team's cross-agency tool overview (spec §6.5), the same shape as the Health page's Setup to
// finish: one row per agency with the tool on (clients on, needing setup, with a problem, items to
// review), each opening that agency's portal tool page through /admin/agencies/<id>/tools/<tool>,
// which sets the switcher scope. Agencies with the tool off fold into one line. Agency names only.
import Link from "next/link";
import type { ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { OverviewRow } from "@/lib/tool-pages/overview";
import type { ToolKey, ToolStatus } from "@/lib/tool-pages/types";
import { ToolStatusChip } from "./ToolStatusChip";

type Props = {
  tool: ToolKey;
  title: string;
  description?: string;
  rows: OverviewRow[];
  off: number;
  /** Team-only controls and links in the header (Sync all, the daily cap, writing rules...). */
  actions?: ReactNode;
  /** Shown above the table, e.g. a sign-in toast. */
  children?: ReactNode;
};

/** The row's chip: a problem wins, then setup left, then on. */
function rowStatus(r: OverviewRow): ToolStatus {
  if (r.problem > 0) return "problem";
  if (r.setup > 0) return "setup";
  return r.on > 0 ? "on" : "off";
}

function Count({ n, tone }: { n: number; tone?: "bad" }) {
  return (
    <span className={cn("tabular-nums", n === 0 ? "text-muted-foreground" : tone === "bad" ? "font-medium text-destructive" : "text-foreground")}>
      {n}
    </span>
  );
}

export function openToolHref(agencyId: string, tool: ToolKey): string {
  return `/admin/agencies/${encodeURIComponent(agencyId)}/tools/${tool}`;
}

export function ToolOverview({ tool, title, description, rows, off, actions, children }: Props) {
  const uses = `${rows.length} ${rows.length === 1 ? "agency uses" : "agencies use"} it`;
  return (
    <div className="mx-auto max-w-[1440px] space-y-6 p-4 sm:p-6 lg:p-8">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold text-foreground">{title}</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {description ? `${description} ` : ""}
            <span className="tabular-nums">{uses}</span>.
          </p>
        </div>
        {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
      </header>
      {children}
      <section aria-label={`${title} by agency`} className="overflow-hidden rounded-2xl border border-border bg-card">
        {rows.length === 0 ? (
          <p className="px-4 py-6 text-sm text-muted-foreground">No agency uses {title} yet.</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="pl-4">Agency</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">On</TableHead>
                <TableHead className="text-right">Needs setup</TableHead>
                <TableHead className="text-right">Problem</TableHead>
                <TableHead className="text-right">To review</TableHead>
                <TableHead className="pr-4 text-right"><span className="sr-only">Open</span></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.agencyId}>
                  <TableCell className="pl-4 font-medium text-foreground">{r.name}</TableCell>
                  <TableCell><ToolStatusChip status={rowStatus(r)} /></TableCell>
                  <TableCell className="text-right"><Count n={r.on} /></TableCell>
                  <TableCell className="text-right"><Count n={r.setup} /></TableCell>
                  <TableCell className="text-right"><Count n={r.problem} tone="bad" /></TableCell>
                  <TableCell className="text-right"><Count n={r.review} /></TableCell>
                  <TableCell className="pr-4 text-right">
                    <Link
                      href={openToolHref(r.agencyId, tool)}
                      prefetch={false}
                      aria-label={`Open ${title} for ${r.name}`}
                      className="inline-flex items-center gap-1 text-sm font-medium text-primary hover:underline"
                    >
                      Open
                      <ChevronRight aria-hidden className="h-4 w-4" />
                    </Link>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
        {off > 0 ? (
          <p className="border-t border-border px-4 py-3 text-sm text-muted-foreground">
            <span className="tabular-nums">{off}</span> {off === 1 ? "agency doesn't" : "agencies don't"} have {title}
          </p>
        ) : null}
      </section>
    </div>
  );
}

/** A plain header link in the overview's style (team-only routes). */
export function OverviewLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link href={href} className="text-sm font-medium text-primary hover:underline">
      {children}
    </Link>
  );
}
