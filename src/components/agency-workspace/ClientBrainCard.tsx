"use client";

// The client's Brain at a glance: how complete it is and what each AI agent is still missing,
// with a button that opens the editor sheet. The team and the agency's staff use the same card.
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { TEAM_READ_ONLY } from "@/lib/portal/read-only";
import { ClientBrainSheet } from "@/components/analytics/clients/ClientBrainSheet";
import { computeCompleteness, emptyBrain, type ClientBrain } from "@/lib/clients/brain";
import { AGENT_KEYS, AGENT_LABELS, missingForAgent } from "@/lib/agency-agents/brain-profile";

export function ClientBrainCard({
  host,
  clientAccountId,
  businessName,
  brain,
  readOnly = false,
  readOnlyNote = TEAM_READ_ONLY,
}: {
  host: "team" | "portal";
  clientAccountId: string;
  businessName: string;
  /** Never carries credentials or the old imported notes; the editor loads its own copy. */
  brain: ClientBrain | null;
  readOnly?: boolean;
  readOnlyNote?: string;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const current = brain ?? emptyBrain();
  const completeness = computeCompleteness(current);

  return (
    <section className="rounded-2xl border border-border bg-card p-5">
      <div className="flex items-center gap-2.5">
        <Sparkles className="h-4 w-4 text-muted-foreground" />
        <h2 className="text-lg font-semibold text-foreground">Client Brain</h2>
      </div>
      <p className="mt-1 text-sm text-muted-foreground">
        What we know about this business. The AI agents work from it, so the fuller it is, the better their work.
      </p>
      {readOnly && <p className="mt-1 text-xs text-muted-foreground">{readOnlyNote}</p>}

      <div className="mt-4">
        <div className="mb-1 flex items-center justify-between text-xs text-muted-foreground">
          <span>Completeness</span>
          <span className="tabular-nums">
            {completeness.filled}/{completeness.total} filled
          </span>
        </div>
        <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
          <div className="h-full rounded-full bg-primary transition-all" style={{ width: `${completeness.pct}%` }} />
        </div>
      </div>

      <ul className="mt-4 space-y-2.5">
        {AGENT_KEYS.map((agent) => {
          const missing = missingForAgent(current, agent);
          return (
            <li key={agent} className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
              <span className="w-16 text-sm font-medium text-foreground">{AGENT_LABELS[agent]}</span>
              {missing.length === 0 ? (
                <span className="rounded-full bg-emerald-500/12 px-2 py-0.5 text-xs font-medium text-emerald-600 ring-1 ring-inset ring-emerald-500/25 dark:text-emerald-400">
                  Has what it needs
                </span>
              ) : (
                <span className="flex flex-wrap items-center gap-1.5">
                  <span className="text-xs text-muted-foreground">Missing</span>
                  {missing.map((m) => (
                    <span
                      key={m.key}
                      className="rounded-full bg-amber-500/12 px-2 py-0.5 text-xs font-medium text-amber-600 ring-1 ring-inset ring-amber-500/25 dark:text-amber-400"
                    >
                      {m.label}
                    </span>
                  ))}
                </span>
              )}
            </li>
          );
        })}
      </ul>

      <div className="mt-5">
        <Button onClick={() => setOpen(true)} disabled={readOnly}>
          Edit Brain
        </Button>
      </div>

      <ClientBrainSheet
        host={host}
        open={open}
        clientId={clientAccountId}
        businessName={businessName}
        onOpenChange={setOpen}
        onSaved={() => router.refresh()}
      />
    </section>
  );
}
