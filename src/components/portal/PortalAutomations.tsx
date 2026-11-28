import type { PortalAutomationRow } from "@/lib/portal/automations";

const STATE: Record<PortalAutomationRow["state"], { label: string; className: string }> = {
  on: { label: "On", className: "bg-emerald-500/12 text-emerald-600 ring-emerald-500/25 dark:text-emerald-400" },
  off: { label: "Off", className: "bg-muted text-muted-foreground ring-border" },
  not_set_up: { label: "Not set up", className: "bg-amber-500/12 text-amber-600 ring-amber-500/25 dark:text-amber-400" },
};

/** Read-only list of a client's automations (server component). */
export function PortalAutomations({ rows }: { rows: PortalAutomationRow[] }) {
  if (rows.length === 0) {
    return (
      <p className="mt-4 rounded-2xl border border-border/60 bg-card px-5 py-8 text-center text-sm text-muted-foreground">
        No automations are included for this client yet.
      </p>
    );
  }
  return (
    <div className="mt-4">
      <ul className="divide-y divide-border/60 overflow-hidden rounded-2xl border border-border/60 bg-card">
        {rows.map((r) => (
          <li key={r.key} className="flex items-start gap-4 px-5 py-4">
            <div className="min-w-0 flex-1">
              <p className="font-medium text-foreground">{r.label}</p>
              {r.details.length > 0 && <p className="mt-0.5 text-sm text-muted-foreground">{r.details.join(" · ")}</p>}
            </div>
            <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset ${STATE[r.state].className}`}>
              {STATE[r.state].label}
            </span>
          </li>
        ))}
      </ul>
      <p className="mt-2 text-xs text-muted-foreground">To change a setting, ask your account manager.</p>
    </div>
  );
}
