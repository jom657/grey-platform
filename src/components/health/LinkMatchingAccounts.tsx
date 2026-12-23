"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { findMatchingAccounts, linkMatchingAccounts } from "@/actions/onboarding-links";
import type { LinkPick, LinkProposal, LinkProposals, LinkResult } from "@/lib/agencies/link-matching";

// "Link matching accounts" on an agency's Onboarding row: looks up the Search Console
// site and GA4 property each client's login can already see, shows the list, and links
// only what stays ticked. Business Profile isn't matched here (Data sources picker).

const SERVICE_LABEL: Record<LinkProposal["service"], string> = { GOOGLE_GSC: "Search Console", GOOGLE_GA: "GA4" };
const BUTTON =
  "rounded-md border border-border bg-card px-2.5 py-1 font-medium text-foreground hover:bg-muted disabled:opacity-50";

const rowKey = (p: Pick<LinkProposal, "clientId" | "service">) => `${p.clientId}|${p.service}`;

/** Why some clients aren't in the list, in plain words. */
export function linkNotes(r: Pick<LinkProposals, "sharedSite" | "noLogin" | "errors">): string[] {
  const notes: string[] = [];
  if (r.sharedSite > 0) {
    notes.push(
      r.sharedSite === 1
        ? "1 client is left out: it shares its website with another client, and an account can belong to only one."
        : `${r.sharedSite} clients are left out: they share a website with another client, and an account can belong to only one.`,
    );
  }
  if (r.noLogin > 0) notes.push(r.noLogin === 1 ? "1 client has no working Google login to look with." : `${r.noLogin} clients have no working Google login to look with.`);
  for (const e of r.errors) notes.push(`Google couldn't list some accounts: ${e}`);
  return notes;
}

/** What the run says when it ends. */
export function linkRunSummary(r: LinkResult): { text: string; ok: boolean } {
  const made = r.linked === 1 ? "Linked 1 account" : `Linked ${r.linked} accounts`;
  const parts = [`${made}.`];
  if (r.failed.length > 0) {
    const names = r.failed.slice(0, 3).map((f) => f.name).join(", ");
    const more = r.failed.length > 3 ? ` and ${r.failed.length - 3} more` : "";
    parts.push(`Couldn't link ${r.failed.length} (${names}${more}): ${r.failed[0].error}.`);
  }
  if (r.skipped > 0) parts.push(`${r.skipped} no longer matched and ${r.skipped === 1 ? "was" : "were"} left alone.`);
  return { text: parts.join(" "), ok: r.failed.length === 0 && r.skipped === 0 };
}

export function LinkMatchingAccounts({ agencyId, missing, disabled }: { agencyId: string; missing: number; disabled?: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [found, setFound] = useState<LinkProposals | null>(null);
  // Per row: the chosen option id, or "" for "don't link".
  const [chosen, setChosen] = useState<Record<string, string>>({});
  const [result, setResult] = useState<{ text: string; ok: boolean } | null>(null);

  async function look() {
    setResult(null);
    setBusy("Looking for matches");
    try {
      const res = await findMatchingAccounts(agencyId);
      if (!res.ok) setResult({ text: res.error, ok: false });
      else {
        setFound(res);
        // One match is ticked; several wait for a pick.
        setChosen(Object.fromEntries(res.proposals.map((p) => [rowKey(p), p.options.length === 1 ? p.options[0].id : ""])));
      }
    } catch {
      setResult({ text: "The connection dropped. Try again.", ok: false });
    }
    setBusy(null);
  }

  async function link(picks: LinkPick[]) {
    setBusy(`Linking ${picks.length}`);
    try {
      const res = await linkMatchingAccounts(agencyId, picks);
      setResult(res.ok ? linkRunSummary(res) : { text: res.error, ok: false });
      if (res.ok) setFound(null);
    } catch {
      setResult({ text: "The connection dropped. Check the grid, then try again.", ok: false });
    }
    setBusy(null);
    router.refresh();
  }

  const picks: LinkPick[] = (found?.proposals ?? [])
    .filter((p) => chosen[rowKey(p)])
    .map((p) => ({ clientId: p.clientId, service: p.service, id: chosen[rowKey(p)] }));
  const notes = found ? linkNotes(found) : [];

  if (missing === 0 && !found && !result && !busy) return null;
  return (
    <>
      {!found && (missing > 0 || busy) && (
        <button type="button" disabled={!!busy || disabled} onClick={look} className={BUTTON}>
          {busy ?? "Link matching accounts"}
        </button>
      )}
      {result && (
        <span role="status" className={result.ok ? "text-muted-foreground" : "text-amber-700 dark:text-amber-400"}>
          {result.text}
        </span>
      )}
      {found && (
        <div className="basis-full rounded-md border border-border bg-card p-3">
          {found.proposals.length === 0 ? (
            <p className="text-sm text-foreground">No matching Search Console or GA4 accounts found.</p>
          ) : (
            <>
              <p className="text-sm text-foreground">
                Found {found.proposals.length === 1 ? "1 match" : `${found.proposals.length} matches`}. Untick anything that looks wrong;
                nothing is linked until you confirm.
              </p>
              <ul className="mt-2 max-h-80 divide-y divide-border/60 overflow-y-auto">
                {found.proposals.map((p) => {
                  const key = rowKey(p);
                  const single = p.options.length === 1;
                  return (
                    <li key={key} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-1.5">
                      <label className="flex min-w-[14rem] flex-1 items-center gap-2 text-foreground">
                        <input
                          type="checkbox"
                          className="accent-primary"
                          disabled={!!busy || !single}
                          checked={!!chosen[key]}
                          onChange={(e) => setChosen((c) => ({ ...c, [key]: e.target.checked ? p.options[0].id : "" }))}
                        />
                        <span className="font-medium">{p.clientName}</span>
                        <span className="text-muted-foreground">{SERVICE_LABEL[p.service]}</span>
                      </label>
                      {single ? (
                        <span className="break-all text-foreground">{p.options[0].label}</span>
                      ) : (
                        <select
                          aria-label={`${SERVICE_LABEL[p.service]} account for ${p.clientName}`}
                          disabled={!!busy}
                          value={chosen[key] ?? ""}
                          onChange={(e) => setChosen((c) => ({ ...c, [key]: e.target.value }))}
                          className="max-w-full rounded-md border border-border bg-background px-2 py-1 text-foreground"
                        >
                          <option value="">Several match: pick one</option>
                          {p.options.map((o) => (
                            <option key={o.id} value={o.id}>
                              {o.label === o.id ? o.label : `${o.label} (${o.id})`}
                            </option>
                          ))}
                        </select>
                      )}
                      <span className="text-muted-foreground">{p.reason === "website" ? "Same website" : "Same name"}</span>
                    </li>
                  );
                })}
              </ul>
            </>
          )}
          {notes.length > 0 && (
            <ul className="mt-2 space-y-0.5 text-muted-foreground">
              {notes.map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
          )}
          <div className="mt-3 flex flex-wrap gap-2">
            {found.proposals.length > 0 && (
              <button type="button" disabled={!!busy || picks.length === 0} onClick={() => link(picks)} className={BUTTON}>
                {busy ?? (picks.length === 1 ? "Link 1 account" : `Link ${picks.length} accounts`)}
              </button>
            )}
            <button
              type="button"
              disabled={!!busy}
              onClick={() => setFound(null)}
              className="rounded-md px-2.5 py-1 text-muted-foreground hover:text-foreground disabled:opacity-50"
            >
              {found.proposals.length > 0 ? "Cancel" : "Close"}
            </button>
          </div>
        </div>
      )}
    </>
  );
}
