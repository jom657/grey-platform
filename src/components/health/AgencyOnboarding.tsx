"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { createMissingDriveFolders } from "@/actions/onboarding-drive";
import { setServiceUnused } from "@/actions/onboarding-services";
import { LinkMatchingAccounts } from "./LinkMatchingAccounts";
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

/** What the folder run says when it ends: how many were made, and what's still missing and why. */
export function driveRunSummary(r: { created: number; failed: { name: string; error: string }[]; stopped: string | null }): {
  text: string;
  ok: boolean;
} {
  const made = r.created === 1 ? "Created 1 folder" : `Created ${r.created} folders`;
  if (r.stopped) return { text: `${r.created ? `${made}, then stopped: ` : "No folders created: "}${r.stopped}`, ok: false };
  if (r.failed.length === 0) return { text: r.created ? `${made}.` : "No client is missing a folder.", ok: true };
  const names = r.failed.slice(0, 3).map((f) => f.name).join(", ");
  const more = r.failed.length > 3 ? ` and ${r.failed.length - 3} more` : "";
  return { text: `${made}. Couldn't create ${r.failed.length} (${names}${more}): ${r.failed[0].error}`, ok: false };
}

/**
 * The rows with Drive shown as connected for clients whose folder this row just made. The
 * page reload that follows a run can land late (another agency's run is still going), and
 * until it does the grid and the button count would still say "Missing".
 */
export function withFoldersMade<T extends { id: string; cells: Cells }>(clients: T[], made: ReadonlySet<string>): T[] {
  if (made.size === 0) return clients;
  return clients.map((c) => (made.has(c.id) && c.cells.DRIVE === "MISSING" ? { ...c, cells: { ...c.cells, DRIVE: "CONNECTED" } } : c));
}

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
  const [foldersMade, setFoldersMade] = useState<ReadonlySet<string>>(() => new Set());
  const clients = withFoldersMade(agency.clients, foldersMade);
  const rows = onlyMissing ? clients.filter((c) => !c.complete) : clients;
  const noFolder = clients.filter((c) => c.cells.DRIVE === "MISSING").length;
  // Clients with no Search Console site or no GA4 property: what "Link matching accounts" can fill.
  const noAccount = clients.filter((c) => c.cells.GOOGLE_GSC === "MISSING" || c.cells.GOOGLE_GA === "MISSING").length;
  const [driveBusy, setDriveBusy] = useState<string | null>(null);
  const [driveResult, setDriveResult] = useState<{ text: string; ok: boolean } | null>(null);

  // A few clients per call (each is several Drive requests), until none are left.
  async function createFolders() {
    setError(null);
    setDriveResult(null);
    const startCount = noFolder;
    setDriveBusy(`Creating folders, 0 of ${startCount}`);
    const total = { created: 0, failed: [] as { id: string; name: string; error: string }[], stopped: null as string | null };
    try {
      for (;;) {
        const res = await createMissingDriveFolders(agency.agencyId, total.failed.map((f) => f.id));
        if (!res.ok) {
          total.stopped = res.error;
          break;
        }
        total.created += res.created;
        const ids = res.createdIds;
        if (ids.length) setFoldersMade((prev) => new Set([...prev, ...ids]));
        total.failed.push(...res.failed);
        total.stopped = res.stopped;
        setDriveBusy(`Creating folders, ${total.created} of ${startCount}`);
        // Done, refused, or a call that got nowhere (never loop on it).
        if (res.stopped || res.remaining === 0 || (res.created === 0 && res.failed.length === 0)) break;
      }
    } catch {
      total.stopped = "The connection dropped. Press the button again to carry on.";
    }
    setDriveBusy(null);
    setDriveResult(driveRunSummary(total));
    router.refresh();
  }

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
      {canEdit && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 text-xs">
          {(noFolder > 0 || driveBusy) && (
            <button
              type="button"
              disabled={!!driveBusy || pending}
              onClick={createFolders}
              className="rounded-md border border-border bg-card px-2.5 py-1 font-medium text-foreground hover:bg-muted disabled:opacity-50"
            >
              {driveBusy ?? `Create missing Drive folders (${noFolder})`}
            </button>
          )}
          {driveResult && (
            <span role="status" className={driveResult.ok ? "text-muted-foreground" : "text-amber-700 dark:text-amber-400"}>
              {driveResult.text}
            </span>
          )}
          <LinkMatchingAccounts agencyId={agency.agencyId} missing={noAccount} disabled={!!driveBusy || pending} />
        </div>
      )}
      {error && (
        <p role="alert" className="px-4 text-sm text-destructive">
          {error}
        </p>
      )}
      {rows.length === 0 ? (
        <p className="px-4 text-sm text-muted-foreground">
          {clients.length === 0 ? "Not set up yet: no clients." : "Every client is fully onboarded."}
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
