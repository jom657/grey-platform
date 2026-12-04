import type { CellState } from "@/lib/agency-workspace/board";
import { cn } from "@/lib/utils";

const PILL: Record<Exclude<CellState, "not_used">, { label: string; className: string }> = {
  linked: { label: "Linked", className: "bg-[var(--good-soft)] text-good" },
  not_linked: { label: "Not linked", className: "bg-[var(--bad-soft)] text-bad" },
  connect_login: { label: "Connect login", className: "bg-[var(--bad-soft)] text-bad" },
  pick_site: { label: "Pick site", className: "bg-[var(--warn-soft)] text-warn" },
};

/** One service cell on the client board. "Not used" is plain muted text, not a pill. */
export function StatusPill({ state }: { state: CellState }) {
  if (state === "not_used") return <span className="text-xs text-muted-foreground">Not used</span>;
  const p = PILL[state];
  return (
    <span className={cn("inline-flex items-center whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium", p.className)}>
      {p.label}
    </span>
  );
}
