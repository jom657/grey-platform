"use client";

// The Add clients screen (spec §5.3), shared by the portal and the team's agency page: the
// agency's Google logins, the businesses they can see matched to clients, one click to create
// and link the ticked ones. Selection logic is in src/lib/agency-workspace/add-clients-state.ts.
import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { createAndLink, startReportingLogin } from "@/actions/agency-workspace";
import type { AddClientsData } from "@/lib/agency-workspace/load-add-clients";
import type { MatchRow } from "@/lib/agency-workspace/match";
import type { ServiceKey } from "@/lib/agency-workspace/board";
import {
  NEW_CLIENT,
  READ_ONLY,
  SERVICE_LABEL,
  SERVICE_ORDER,
  bucketOf,
  canTick,
  chooseCandidate,
  footerCounts,
  initialState,
  pickProperty,
  submitSelections,
  tick,
  type Bucket,
} from "@/lib/agency-workspace/add-clients-state";
import { AddOneClient } from "./AddOneClient";

const TABS: { key: Bucket; label: string }[] = [
  { key: "matched", label: "Matched" },
  { key: "already", label: "Already a client" },
  { key: "new", label: "New" },
  { key: "notsure", label: "Not sure" },
];
const LIST_NOUN: Record<string, string> = {
  "Search Console": "Search Console sites",
  "Business Profile": "Business Profile locations",
  "Google Ads": "Google Ads accounts",
  "Google Analytics": "Google Analytics properties",
};
const selectClass = "h-8 max-w-[14rem] rounded-[var(--radius-input)] border border-input bg-background px-2 text-sm text-foreground";

export function loginErrorText(e: { viaLabel: string; message: string }): string {
  const i = e.message.indexOf(": ");
  if (i < 0) return `${e.viaLabel}: ${e.message}`;
  const noun = e.message.slice(0, i);
  return `${e.viaLabel}: couldn't list ${LIST_NOUN[noun] ?? noun} (${e.message.slice(i + 2)})`;
}

function googleNote(g: string | undefined): { ok: boolean; text: string } | null {
  if (g === "ok") return { ok: true, text: "Google login connected." };
  if (g === "error") return { ok: false, text: "Couldn't connect that Google login. Try again." };
  if (g === "missing_scope") {
    return { ok: false, text: "A box was unticked on Google's screen, so nothing was saved. Connect again and tick every box." };
  }
  return null;
}

function Cell({ row, service, state, onPick }: { row: MatchRow; service: ServiceKey; state: ReturnType<typeof initialState>; onPick: (externalId: string) => void }) {
  const list = row.properties[service];
  if (!list?.length) return <span className="text-xs text-muted-foreground">Not found</span>;
  const blocked = row.blocked[service];
  if (blocked) {
    const name = row.blockedClientName[service];
    return <span className="text-xs text-muted-foreground">{blocked === "used_by_other_agency" ? "Used by another agency" : name ? `Linked to ${name}` : "Linked to another client"}</span>;
  }
  if (row.alreadyLinked[service]?.length) {
    return <span className="inline-flex rounded-full bg-[var(--good-soft)] px-2.5 py-0.5 text-xs font-medium text-good">Linked</span>;
  }
  if (list.length === 1) return <span className="text-sm text-foreground">{list[0].label}</span>;
  return (
    <select aria-label={`${SERVICE_LABEL[service]} for ${row.businessName}`} className={selectClass} value={state.picks[row.key]?.[service] ?? list[0].externalId} onChange={(e) => onPick(e.target.value)}>
      {list.map((p) => (
        <option key={p.externalId} value={p.externalId}>{p.label}</option>
      ))}
    </select>
  );
}

export function AddClients({
  agencyId,
  data,
  readOnly = false,
  googleParam,
  initialTab = "matched",
  scope = "portal",
}: {
  agencyId: string;
  data: AddClientsData;
  readOnly?: boolean;
  googleParam?: string;
  initialTab?: Bucket;
  /** Which host calls the actions: "team" on the team console (an admin's preview cookie doesn't apply there). */
  scope?: "portal" | "team";
}) {
  const router = useRouter();
  const { rows, logins, errors } = data;
  const [state, setState] = useState(() => initialState(rows));
  const [tab, setTab] = useState<Bucket>(initialTab);
  const [oneOpen, setOneOpen] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const note = googleNote(googleParam);

  const buckets = useMemo(() => {
    const b: Record<Bucket, MatchRow[]> = { matched: [], already: [], new: [], notsure: [] };
    for (const r of rows) b[bucketOf(r)].push(r);
    return b;
  }, [rows]);
  const counts = footerCounts(rows, state);
  const visible = buckets[tab];
  const connected = logins.filter((l) => l.status === "CONNECTED").length;
  const reconnect = logins.filter((l) => l.status === "BROKEN").length;
  const hint = readOnly ? READ_ONLY : undefined;

  function connect() {
    start(async () => {
      try {
        const { url } = await startReportingLogin(agencyId, scope);
        window.location.href = url;
      } catch (e) {
        setMessage({ ok: false, text: e instanceof Error && e.message === READ_ONLY ? READ_ONLY : "Couldn't start the Google sign-in. Try again." });
      }
    });
  }

  function submit() {
    start(async () => {
      const out = await submitSelections(agencyId, rows, state, (a, s) => createAndLink(a, s, scope));
      if (!out.ok) {
        setMessage({ ok: false, text: out.message });
        return;
      }
      setMessage({ ok: true, text: [out.message, ...out.skipped.map((s) => `Skipped: ${s}`)].join(". ") });
      toast.success(out.message);
      router.refresh();
    });
  }

  const steps = [
    { n: 1, title: "Google connected", body: connected ? `${connected} login${connected === 1 ? "" : "s"}${reconnect ? `, ${reconnect} to reconnect` : ""}` : "No login connected yet" },
    { n: 2, title: "Check the matches", body: `${rows.length} business${rows.length === 1 ? "" : "es"} found` },
    { n: 3, title: "Create and link", body: "Tick the ones to add" },
  ];

  return (
    <div className="space-y-4 pb-24">
      <div className="grid gap-3 sm:grid-cols-3">
        {steps.map((s) => (
          <section key={s.n} className="flex items-start gap-3 rounded-2xl border border-border bg-card p-4">
            <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-semibold text-foreground">{s.n}</span>
            <div>
              <h2 className="text-sm font-semibold text-foreground">{s.title}</h2>
              <p className="text-sm text-muted-foreground">{s.body}</p>
            </div>
          </section>
        ))}
      </div>

      <section className="rounded-2xl border border-border bg-card p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <ul className="flex flex-wrap gap-2" aria-label="Google logins">
            {logins.length === 0 && <li className="text-sm text-muted-foreground">Connect a Google login to find your clients&apos; accounts.</li>}
            {logins.map((l) => (
              <li key={l.id} className={cn("rounded-full border px-3 py-1 text-sm", l.status === "CONNECTED" ? "border-border text-foreground" : "border-border text-bad")}>
                {l.accountEmail}{l.status === "BROKEN" ? " (reconnect)" : ""}
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" size="sm" onClick={connect} disabled={readOnly || pending} title={hint}>Connect another Google login</Button>
            <Button variant="outline" size="sm" onClick={() => setOneOpen(true)} disabled={readOnly || pending} title={hint}>Add one client</Button>
          </div>
        </div>
        {scope !== "team" && (
          <p className="mt-2 text-xs text-muted-foreground">
            A shared-account property with no website, such as a Google Ads account, shows here only next to a matching client website. Otherwise the platform team links it.
          </p>
        )}
        {readOnly && <p className="mt-2 text-xs text-muted-foreground">{READ_ONLY}</p>}
        {note && <p role="status" className={cn("mt-3 text-sm", note.ok ? "text-good" : "text-bad")}>{note.text}</p>}
      </section>

      {errors.length > 0 && (
        <ul role="alert" className="space-y-1 rounded-2xl border border-border bg-[var(--warn-soft)] p-4 text-sm text-warn">
          {errors.map((e, i) => (
            <li key={`${e.viaLabel}-${i}`}>{loginErrorText(e)}</li>
          ))}
        </ul>
      )}

      <section className="overflow-hidden rounded-2xl border border-border bg-card">
        <nav className="flex gap-1 overflow-x-auto border-b border-border px-4 py-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" aria-label="Match filter">
          {TABS.map((t) => (
            <button
              key={t.key}
              type="button"
              aria-pressed={t.key === tab}
              onClick={() => setTab(t.key)}
              className={cn("inline-flex min-h-[44px] shrink-0 items-center whitespace-nowrap rounded-full px-3 text-sm font-medium transition-colors", t.key === tab ? "bg-foreground text-background" : "text-muted-foreground hover:bg-muted")}
            >
              {`${t.label} ${buckets[t.key].length}`}
            </button>
          ))}
        </nav>
        {visible.length === 0 ? (
          <p className="px-4 py-10 text-center text-sm text-muted-foreground">
            {rows.length === 0 ? "No businesses found yet. Connect a Google login to look." : "Nothing here."}
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border text-left text-xs font-medium text-muted-foreground">
                  <th className="w-10 px-4 py-2"><span className="sr-only">Add</span></th>
                  <th className="px-3 py-2">Business</th>
                  {SERVICE_ORDER.map((s) => (
                    <th key={s} className="px-3 py-2">{SERVICE_LABEL[s]}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {visible.map((r) => {
                  const bucket = bucketOf(r);
                  return (
                    <tr key={r.key}>
                      <td className="px-4 py-3">
                        <input
                          type="checkbox"
                          className="h-4 w-4 accent-[var(--primary)]"
                          aria-label={`Add ${r.businessName}`}
                          checked={!!state.ticked[r.key] && canTick(r, state)}
                          disabled={!canTick(r, state)}
                          onChange={(e) => setState((s) => tick(s, r.key, e.target.checked))}
                        />
                      </td>
                      <td className="px-3 py-3">
                        <div className="font-medium text-foreground">{r.businessName}</div>
                        <div className="text-xs text-muted-foreground">{r.key.startsWith("name:") || r.key.startsWith("id:") ? "No website" : r.key}</div>
                        {bucket === "notsure" ? (
                          <select
                            aria-label={`Client for ${r.businessName}`}
                            className={cn(selectClass, "mt-1")}
                            value={state.candidate[r.key] ?? ""}
                            onChange={(e) => setState((s) => chooseCandidate(s, r.key, e.target.value))}
                          >
                            <option value="">Choose a client…</option>
                            {r.candidates.map((c) => (
                              <option key={c.id} value={c.id}>{c.businessName}</option>
                            ))}
                            <option value={NEW_CLIENT}>Create as a new client</option>
                          </select>
                        ) : (
                          r.client && <div className="text-xs text-muted-foreground">Client: {r.client.businessName}</div>
                        )}
                      </td>
                      {SERVICE_ORDER.map((s) => (
                        <td key={s} className="px-3 py-3">
                          <Cell row={r} service={s} state={state} onPick={(id) => setState((st) => pickProperty(st, r.key, s, id))} />
                        </td>
                      ))}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <div className="sticky bottom-4 z-10 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-card px-4 py-3">
        <div className="text-sm">
          <p className="text-foreground">{`${counts.selected} selected · ${counts.linked} get linked, ${counts.created} are created`}</p>
          {message && <p role="status" className={cn("text-xs", message.ok ? "text-muted-foreground" : "text-bad")}>{message.text}</p>}
        </div>
        <Button onClick={submit} disabled={readOnly || pending || counts.selected === 0} title={hint}>
          {pending ? "Working…" : `Create and link ${counts.selected}`}
        </Button>
      </div>

      <AddOneClient agencyId={agencyId} scope={scope} rows={rows} open={oneOpen} onOpenChange={setOneOpen} onDone={() => router.refresh()} />
    </div>
  );
}

