import Link from "next/link";
import { ChevronRight } from "lucide-react";
import type { CellState } from "@/lib/agency-workspace/board";
import { cn } from "@/lib/utils";

const PILL: Record<Exclude<CellState, "not_used">, { label: string; className: string }> = {
  linked: { label: "Linked", className: "bg-[var(--good-soft)] text-good" },
  not_linked: { label: "Not linked", className: "bg-[var(--bad-soft)] text-bad" },
  connect_login: { label: "Connect login", className: "bg-[var(--bad-soft)] text-bad" },
  pick_site: { label: "Pick site", className: "bg-[var(--warn-soft)] text-warn" },
};

/**
 * One service cell on the client board. "Not used" is plain muted text, not a pill.
 * With `href` (team), anything not yet working is a link to fix it: "Not linked" reads "Link".
 */
export function StatusPill({ state, href, label }: { state: CellState; href?: string; label?: string }) {
  if (state === "not_used") return <span className="text-xs text-muted-foreground">Not used</span>;
  const p = PILL[state];
  if (href && state !== "linked") {
    return (
      <Link
        href={href}
        aria-label={label ? `${state === "not_linked" ? "Link" : p.label} ${label}` : undefined}
        className={cn(
          "inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset ring-current/30 transition-colors hover:ring-current",
          p.className,
        )}
      >
        {state === "not_linked" ? "Link" : p.label}
        <ChevronRight className="h-3 w-3" aria-hidden />
      </Link>
    );
  }
  return (
    <span className={cn("inline-flex items-center whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium", p.className)}>
      {p.label}
    </span>
  );
}

/** Next to a client's name: last month's report is drafted and waiting to be published. */
export function ReportReadyPill() {
  return (
    <span className="inline-flex shrink-0 items-center whitespace-nowrap rounded-full bg-primary/12 px-2 py-0.5 text-xs font-medium text-primary ring-1 ring-inset ring-primary/25">
      Report ready
    </span>
  );
}
