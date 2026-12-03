"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { setServiceUnused } from "@/actions/onboarding-services";
import type { AgencyChecklistItem, CellState, Cells, OnboardingService } from "@/lib/platform-health/onboarding";

type Client = { id: string; name: string; cells: Cells; complete: boolean };
export type MatrixAgency = {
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

export function OnboardingMatrix({ agencies, canEdit }: { agencies: MatrixAgency[]; canEdit: boolean }) {
  const [onlyMissing, setOnlyMissing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const router = useRouter();

  function toggle(clientId: string, service: "GOOGLE_ADS" | "LSA", unused: boolean) {
    setError(null);
    startTransition(async () => {
      const res = await setServiceUnused(clientId, service, unused);
      if (!res.ok) setError(res.error);
      else router.refresh();
    });
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-4">
        <label className="flex items-center gap-2 text-sm text-foreground">
          <input type="checkbox" checked={onlyMissing} onChange={(e) => setOnlyMissing(e.target.checked)} className="size-4 accent-primary" />
          Only clients with something missing
        </label>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      </div>

      {agencies.length === 0 && <p className="text-sm text-muted-foreground">No agencies yet.</p>}

      {agencies.map((a) => {
        const rows = onlyMissing ? a.clients.filter((c) => !c.complete) : a.clients;
        const done = a.clients.filter((c) => c.complete).length;
        return (
          <section key={a.agencyId} className="rounded-lg border border-border bg-card">
            <header className="space-y-3 border-b border-border p-4">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h2 className="text-base font-semibold text-foreground">{a.agencyName}</h2>
                <p className="text-sm text-muted-foreground">
                  {a.clients.length === 0 ? "No clients yet" : `${done} of ${a.clients.length} fully onboarded`}
                </p>
              </div>
              <ul className="flex flex-wrap gap-x-5 gap-y-1 text-xs">
                {a.checklist.map((i) => (
                  <li key={i.key} className={i.ok ? "text-foreground" : "text-amber-700 dark:text-amber-400"}>
                    <span aria-hidden>{i.ok ? "✓" : "–"}</span> {i.label}: <span className="text-muted-foreground">{i.detail}</span>
                  </li>
                ))}
              </ul>
            </header>
            {rows.length === 0 ? (
              <p className="p-4 text-sm text-muted-foreground">
                {a.clients.length === 0 ? "Not set up yet: no clients." : "Every client is fully onboarded."}
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-left text-xs text-muted-foreground">
                      <th className="px-4 py-2 font-medium">Client</th>
                      {COLUMNS.map((c) => (
                        <th key={c.key} className="px-3 py-2 font-medium whitespace-nowrap">{c.label}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((c) => (
                      <tr key={c.id} className="border-t border-border/60">
                        <td className="px-4 py-2 font-medium text-foreground">{c.name}</td>
                        {COLUMNS.map((col) => {
                          const state = c.cells[col.key];
                          const s = CELL[state];
                          const optional = col.key === "GOOGLE_ADS" || col.key === "LSA";
                          const canToggle = canEdit && optional && state !== "NOT_APPLICABLE";
                          return (
                            <td key={col.key} className={`px-3 py-2 whitespace-nowrap ${s.cls}`}>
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
          </section>
        );
      })}
    </div>
  );
}
