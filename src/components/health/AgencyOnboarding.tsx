"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { setServiceUnused } from "@/actions/onboarding-services";
import type { AgencyChecklistItem, CellState, Cells, OnboardingService } from "@/lib/platform-health/onboarding";

// One agency's onboarding: its setup checklist and every active client against the services it
// needs. Shown when an agency row is expanded on /admin/agencies (Jom, 2026-12-08: the separate
// Onboarding page moved there).

type Client = { id: string; name: string; cells: Cells; complete: boolean };
export type AgencyOnboardingData = {
  agencyId: string;
  agencyName: string;
  checklist: AgencyChecklistItem[];
  clients: Client[];
};

const COLUMNS: Array<{ key: OnboardingService; label: string }> = [
  { key: "GOOGLE_GBP", label: "Business Profile" },
  { key: "GOOGLE_GSC", label: "Search Console" },
  { key: "GOOGLE_GA", label: "GA4" },
  { key: "WEBSITE", label: "Website" },
  { key: "DRIVE", label: "Drive" },
  { key: "GOOGLE_ADS", label: "Google Ads" },
  { key: "LSA", label: "LSA" },
];

const CELL: Record<CellState, { text: string; mark: string; cls: string }> = {
  CONNECTED: { text: "Connected", mark: "✓", cls: "text-emerald-700 dark:text-emerald-400" },
  MISSING: { text: "Missing", mark: "–", cls: "text-amber-700 dark:text-amber-400" },
  BROKEN: { text: "Broken", mark: "!", cls: "text-destructive font-medium" },
  NOT_USED: { text: "Not used", mark: "○", cls: "text-muted-foreground" },
  NOT_APPLICABLE: { text: "n/a", mark: "", cls: "text-muted-foreground/60" },
};

/** "2 of 4 onboarded", or "No clients yet". */
export function onboardingProgress(a: Pick<AgencyOnboardingData, "clients">): { text: string; complete: boolean } {
  const done = a.clients.filter((c) => c.complete).length;
  if (a.clients.length === 0) return { text: "No clients yet", complete: false };
  return { text: `${done} of ${a.clients.length} onboarded`, complete: done === a.clients.length };
}

export function AgencyOnboarding({
  agency,
  canEdit,
  onlyMissing,
}: {
  agency: AgencyOnboardingData;
  canEdit: boolean;
  onlyMissing: boolean;
}) {
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const router = useRouter();
  const rows = onlyMissing ? agency.clients.filter((c) => !c.complete) : agency.clients;

  function toggle(clientId: string, service: "GOOGLE_ADS" | "LSA", unused: boolean) {
    setError(null);
    startTransition(async () => {
      const res = await setServiceUnused(clientId, service, unused);
      if (!res.ok) setError(res.error);
      else router.refresh();
    });
  }

  return (
    <div className="space-y-3">
      <ul className="flex flex-wrap gap-x-5 gap-y-1 px-4 text-xs" aria-label={`${agency.agencyName} setup`}>
        {agency.checklist.map((i) => (
          <li key={i.key} className={i.ok ? "text-foreground" : "text-amber-700 dark:text-amber-400"}>
            <span aria-hidden>{i.ok ? "✓" : "–"}</span> {i.label}: <span className="text-muted-foreground">{i.detail}</span>
          </li>
        ))}
      </ul>
      {error && (
        <p role="alert" className="px-4 text-sm text-destructive">
          {error}
        </p>
      )}
      {rows.length === 0 ? (
        <p className="px-4 text-sm text-muted-foreground">
          {agency.clients.length === 0 ? "Not set up yet: no clients." : "Every client is fully onboarded."}
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-muted-foreground">
                <th className="px-4 py-2 font-medium">Client</th>
                {COLUMNS.map((c) => (
                  <th key={c.key} className="whitespace-nowrap px-3 py-2 font-medium">
                    {c.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((c) => (
                <tr key={c.id} className="border-t border-border/60">
                  <td className="min-w-[12rem] px-4 py-2 font-medium text-foreground">{c.name}</td>
                  {COLUMNS.map((col) => {
                    const state = c.cells[col.key];
                    const s = CELL[state];
                    const optional = col.key === "GOOGLE_ADS" || col.key === "LSA";
                    const canToggle = canEdit && optional && state !== "NOT_APPLICABLE";
                    return (
                      <td key={col.key} className={`whitespace-nowrap px-3 py-2 ${s.cls}`}>
                        <span aria-hidden>{s.mark}</span> {s.text}
                        {canToggle && (
                          <button
                            type="button"
                            disabled={pending}
                            onClick={() => toggle(c.id, col.key as "GOOGLE_ADS" | "LSA", state !== "NOT_USED")}
                            className="ml-2 text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline disabled:opacity-50"
                          >
                            {state === "NOT_USED" ? "Used" : "Not used"}
                          </button>
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
