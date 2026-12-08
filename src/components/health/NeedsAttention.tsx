import Link from "next/link";
import type { NeedsAttentionGroup } from "@/lib/platform-health/read";
import { opensAgency } from "@/lib/agencies/constants";

const KIND_LABEL: Record<string, string> = {
  GREY_NOT_CONNECTED: "Platform login",
  LOGIN_BROKEN: "Broken logins",
  ANALYTICS_FAILING: "Analytics failing",
  ANALYTICS_STALE: "Analytics stale",
  AUTOMATION_FAILED: "Automations failed",
  CLIENT_EMAIL_OFF: "Client email off",
};

/** "since 3 Dec" (UTC, same day the problem was first seen). */
export function formatSince(d: Date): string {
  return `since ${d.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" })}`;
}

export function NeedsAttention({ groups, total, notSetUp = 0 }: { groups: NeedsAttentionGroup[]; total: number; notSetUp?: number }) {
  return (
    <section aria-labelledby="needs-attention" className="space-y-3">
      <h2 id="needs-attention" className="text-lg font-semibold text-foreground">
        Needs attention{total > 0 ? ` (${total})` : ""}
      </h2>
      {groups.length === 0 && total === 0 && notSetUp === 0 && (
        <p className="rounded-lg border border-border bg-card p-4 text-sm text-foreground">
          All clear. No logins, analytics sources or automations are failing.
        </p>
      )}
      {groups.length === 0 && total === 0 && notSetUp > 0 && (
        <p className="rounded-lg border border-border bg-card p-4 text-sm text-foreground">
          Nothing is failing, but {notSetUp} {notSetUp === 1 ? "agency has" : "agencies have"} no clients yet, so there is nothing to check.
        </p>
      )}
      {groups.map((g) => (
        <div key={`${g.agencyId ?? "-"}|${g.kind}`} className="rounded-lg border border-border bg-card">
          <header className="flex flex-wrap items-baseline justify-between gap-2 border-b border-border px-4 py-2.5">
            <h3 className="text-sm font-semibold text-foreground">
              {g.agencyName} <span className="font-normal text-muted-foreground">· {KIND_LABEL[g.kind] ?? g.kind}</span>
            </h3>
            <span className="text-xs text-amber-700 dark:text-amber-400">{g.items.length + g.more}</span>
          </header>
          <ul className="divide-y divide-border">
            {g.items.map((i) => (
              <li key={i.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-2.5 text-sm">
                <span className="min-w-0 flex-1 text-foreground">
                  {i.clientName && !i.message.startsWith(i.clientName) ? <span className="text-muted-foreground">{i.clientName} · </span> : null}
                  {i.message}
                </span>
                <span className="text-xs text-muted-foreground">{formatSince(i.since)}</span>
                {i.fixHref && (
                  <Link href={i.fixHref} prefetch={opensAgency(i.fixHref) ? false : undefined} className="rounded-md border border-border px-2.5 py-1 text-xs font-medium text-foreground hover:bg-muted">
                    Fix
                  </Link>
                )}
              </li>
            ))}
          </ul>
          {g.more > 0 && <p className="border-t border-border px-4 py-2 text-xs text-muted-foreground">and {g.more} more</p>}
        </div>
      ))}
    </section>
  );
}
