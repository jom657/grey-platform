"use client";

import { useCallback, useEffect, useMemo, useState, useTransition } from "react";
import { toast } from "sonner";
import { formatDistanceToNow, format } from "date-fns";
import { Building2, Users, ScrollText, Plus, Search, Lock, ExternalLink, Loader2, KeyRound, ShieldAlert, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import {
  listAgencyCredentials,
  revealAgencyCredential,
  listVaultEntries,
  revealVaultEntry,
  listVaultAudit,
  listVaultClients,
  countLegacyPasswords,
  moveAllCredentialsToVault,
  type getVaultStatus,
  type AgencyRow,
} from "@/actions/vault";
import { RevealButton } from "./RevealButton";
import { SaveLoginDialog } from "./SaveLoginDialog";

type Status = Awaited<ReturnType<typeof getVaultStatus>>;
type EntryRow = Awaited<ReturnType<typeof listVaultEntries>>[number];
type AuditRow = Awaited<ReturnType<typeof listVaultAudit>>[number];
type Tab = "company" | "clients" | "audit";

const host = (u: string | null) => {
  if (!u) return null;
  try {
    return new URL(u.includes("://") ? u : `https://${u}`).hostname.replace(/^www\./, "");
  } catch {
    return u;
  }
};

const COLLECTION_CHIP: Record<string, string> = {
  "Agency/Tools": "bg-sky-500/12 text-sky-600 dark:text-sky-300 ring-sky-500/25",
  "Agency/Company": "bg-amber-500/12 text-amber-600 dark:text-amber-300 ring-amber-500/25",
};
const ACTION_CHIP: Record<string, string> = {
  REVEAL: "bg-amber-500/12 text-amber-600 dark:text-amber-300 ring-amber-500/25",
  CREATE: "bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 ring-emerald-500/25",
  UPDATE: "bg-sky-500/12 text-sky-600 dark:text-sky-300 ring-sky-500/25",
  MOVE: "bg-primary/12 text-primary ring-primary/25",
  UNLINK: "bg-muted text-muted-foreground ring-border/60",
};

function Chip({ className, children }: { className: string; children: React.ReactNode }) {
  return <span className={`inline-flex whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset ${className}`}>{children}</span>;
}

function Empty({ icon: Icon, title, sub }: { icon: typeof KeyRound; title: string; sub: string }) {
  return (
    <div className="rounded-2xl border border-dashed border-border/60 bg-card/20 px-6 py-14 text-center">
      <span className="mx-auto grid h-12 w-12 place-items-center rounded-2xl bg-emerald-500/10 ring-1 ring-inset ring-emerald-500/20">
        <Icon className="h-5 w-5 text-emerald-500 dark:text-emerald-400" />
      </span>
      <p className="mt-3 text-[14px] font-semibold">{title}</p>
      <p className="mt-1 mx-auto max-w-sm text-[12.5px] text-muted-foreground leading-relaxed">{sub}</p>
    </div>
  );
}

const TH = "p-2.5 text-left text-[10.5px] font-semibold uppercase tracking-wide text-muted-foreground whitespace-nowrap";
const TD = "p-2.5 align-middle";

export function VaultView({ status }: { status: Status }) {
  const isAdmin = status.role === "ADMIN";
  const [tab, setTab] = useState<Tab>("company");
  const tabs: [Tab, string, typeof Building2][] = [
    ["company", "Company", Building2],
    ["clients", "Client logins", Users],
    ...(isAdmin ? ([["audit", "Audit", ScrollText]] as [Tab, string, typeof Building2][]) : []),
  ];

  return (
    <TooltipProvider>
      <div className="space-y-5">
        <div className="flex items-center gap-1 border-b border-border/50 overflow-x-auto">
          {tabs.map(([id, label, Icon]) => (
            <button
              key={id}
              onClick={() => setTab(id)}
              className={`relative inline-flex items-center gap-1.5 whitespace-nowrap px-3.5 py-2.5 text-[12.5px] font-medium transition-colors ${
                tab === id ? "text-foreground" : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {label}
              {tab === id && <span className="absolute inset-x-2 -bottom-px h-0.5 rounded-full bg-emerald-500 dark:bg-emerald-400" />}
            </button>
          ))}
        </div>

        {tab === "company" && <CompanyTab status={status} />}
        {tab === "clients" && <ClientsTab />}
        {tab === "audit" && isAdmin && <AuditTab />}
      </div>
    </TooltipProvider>
  );
}

function CompanyTab({ status }: { status: Status }) {
  const [rows, setRows] = useState<AgencyRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [saving, setSaving] = useState(false);
  const [loading, startLoading] = useTransition();

  // refresh = ask the bridge to sync with Vaultwarden first, so logins added or
  // moved in the web vault show up. Done on page open and via Resync. A bridge
  // outage comes back as { ok: false } → shown inline, never a raw throw.
  const load = useCallback((refresh = false) => {
    startLoading(async () => {
      try {
        const res = await listAgencyCredentials({ refresh });
        if (res.ok) {
          setRows(res.rows);
          setError(null);
        } else {
          setRows([]);
          setError(res.error);
        }
      } catch (e) {
        setRows([]);
        setError(e instanceof Error ? e.message : "Couldn't load company logins");
      }
    });
  }, []);
  useEffect(() => {
    if (status.agencyConfigured) load(true);
  }, [load, status.agencyConfigured]);

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return (rows ?? []).filter((r) => !needle || [r.name, r.url, r.username].some((v) => v?.toLowerCase().includes(needle)));
  }, [rows, q]);

  if (!status.agencyConfigured) {
    return (
      <Empty
        icon={Building2}
        title="Company logins aren't connected"
        sub="Set VAULT_BRIDGE_AGENCY_TOKEN once the vault bridge's Agency Reader account is set up."
      />
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-[200px] max-w-sm">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, site or username…" className="h-9 pl-9" />
        </div>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button size="sm" variant="outline" className="h-9 gap-1.5 ml-auto" disabled={loading} onClick={() => load(true)}>
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
              Resync
            </Button>
          </TooltipTrigger>
          <TooltipContent>Pull the latest from Vaultwarden (e.g. logins just added in the web vault)</TooltipContent>
        </Tooltip>
        <Button size="sm" className="h-9 gap-1.5" onClick={() => setSaving(true)}>
          <Plus className="h-3.5 w-3.5" />
          Save login
        </Button>
      </div>

      {error ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl px-4 py-3 bg-amber-500/[0.08] ring-1 ring-inset ring-amber-500/20">
          <div className="flex items-center gap-2.5 text-[12.5px] text-amber-700 dark:text-amber-300">
            <ShieldAlert className="h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
          <Button size="sm" variant="outline" className="h-8 shrink-0" disabled={loading} onClick={() => load(true)}>
            {loading && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
            Retry
          </Button>
        </div>
      ) : rows === null || (loading && rows.length === 0) ? (
        <div className="flex justify-center py-14">
          <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
        </div>
      ) : shown.length === 0 ? (
        <Empty icon={KeyRound} title={q ? "No matches" : "No company logins yet"} sub={q ? "Try a different search." : "Save the first tool or company login."} />
      ) : (
        <div className="overflow-auto rounded-2xl border border-border/60 max-h-[70vh]">
          <table className="w-full min-w-[760px] text-[12.5px]">
            <thead className="sticky top-0 z-10 bg-card">
              <tr>
                <th className={TH}>Name</th>
                <th className={TH}>Site</th>
                <th className={TH}>Username</th>
                <th className={TH}>Collection</th>
                <th className={TH}>Changed</th>
                <th className={TH}>Password</th>
                <th className={TH} />
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => (
                <tr key={r.id} className="border-t border-border/50 hover:bg-muted/30">
                  <td className={`${TD} font-medium`}>{r.name}</td>
                  <td className={TD}>
                    {r.url ? (
                      <a href={r.url.includes("://") ? r.url : `https://${r.url}`} target="_blank" rel="noreferrer" className="text-primary hover:underline">
                        {host(r.url)}
                      </a>
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </td>
                  <td className={`${TD} text-muted-foreground`}>{r.username ?? "—"}</td>
                  <td className={TD}>
                    <Chip className={COLLECTION_CHIP[r.collection]}>{r.collection === "Agency/Tools" ? "Tools" : "Company"}</Chip>
                  </td>
                  <td className={`${TD} whitespace-nowrap text-muted-foreground`}>
                    {formatDistanceToNow(new Date(r.revisionDate), { addSuffix: true })}
                  </td>
                  <td className={TD}>
                    {r.canReveal ? (
                      <RevealButton reveal={() => revealAgencyCredential(r.id)} />
                    ) : (
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                            <Lock className="h-3.5 w-3.5" />
                            <span className="text-[11.5px]">Restricted</span>
                          </span>
                        </TooltipTrigger>
                        <TooltipContent>Admins and managers only</TooltipContent>
                      </Tooltip>
                    )}
                  </td>
                  <td className={`${TD} text-right`}>
                    {r.webUrl && (
                      <a href={r.webUrl} target="_blank" rel="noreferrer" title="Open in Vaultwarden" aria-label="Open in Vaultwarden" className="inline-flex text-muted-foreground hover:text-foreground">
                        <ExternalLink className="h-3.5 w-3.5" />
                      </a>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <SaveLoginDialog open={saving} onOpenChange={setSaving} scopes={["AGENCY_TOOLS", "AGENCY_COMPANY"]} onSaved={() => load(true)} />
    </div>
  );
}

function ClientsTab() {
  const [rows, setRows] = useState<EntryRow[] | null>(null);
  const [clients, setClients] = useState<{ id: string; businessName: string }[]>([]);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setRows(await listVaultEntries({ scope: "CLIENT" }));
  }, []);
  useEffect(() => {
    let live = true;
    Promise.all([listVaultEntries({ scope: "CLIENT" }), listVaultClients()]).then(([r, c]) => {
      if (!live) return;
      setRows(r);
      setClients(c);
    });
    return () => {
      live = false;
    };
  }, []);

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2">
        <p className="text-[12.5px] text-muted-foreground">
          Logins saved here. Credentials added on a project&apos;s Credentials tab live with that project.
        </p>
        <Button size="sm" className="h-9 gap-1.5 ml-auto shrink-0" onClick={() => setSaving(true)}>
          <Plus className="h-3.5 w-3.5" />
          Save login
        </Button>
      </div>

      {rows === null ? (
        <div className="flex justify-center py-14">
          <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
        </div>
      ) : rows.length === 0 ? (
        <Empty icon={Users} title="No client logins saved here yet" sub="Save one to put it straight into that client's vault collection." />
      ) : (
        <div className="overflow-auto rounded-2xl border border-border/60 max-h-[70vh]">
          <table className="w-full min-w-[760px] text-[12.5px]">
            <thead className="sticky top-0 z-10 bg-card">
              <tr>
                <th className={TH}>Client</th>
                <th className={TH}>Name</th>
                <th className={TH}>Site</th>
                <th className={TH}>Username</th>
                <th className={TH}>Saved by</th>
                <th className={TH}>Password</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className="border-t border-border/50 hover:bg-muted/30">
                  <td className={`${TD} font-medium`}>{r.clientName ?? "—"}</td>
                  <td className={TD}>{r.name}</td>
                  <td className={`${TD} text-muted-foreground`}>{host(r.url) ?? "—"}</td>
                  <td className={`${TD} text-muted-foreground`}>{r.username ?? "—"}</td>
                  <td className={`${TD} whitespace-nowrap text-muted-foreground`}>
                    {r.createdByName ?? "—"} · {format(new Date(r.createdAt), "MMM d")}
                  </td>
                  <td className={TD}>
                    <RevealButton reveal={() => revealVaultEntry(r.id)} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <SaveLoginDialog open={saving} onOpenChange={setSaving} scopes={["CLIENT"]} clients={clients} onSaved={load} />
    </div>
  );
}

function AuditTab() {
  const [rows, setRows] = useState<AuditRow[] | null>(null);
  const [legacy, setLegacy] = useState<{ projects: number; passwords: number } | null>(null);
  const [moving, startMoving] = useTransition();
  const [skipped, setSkipped] = useState<{ projectId: string; name: string; reason: string }[]>([]);

  const load = useCallback(async () => {
    const [a, l] = await Promise.all([listVaultAudit(), countLegacyPasswords()]);
    setRows(a);
    setLegacy(l);
  }, []);
  useEffect(() => {
    let live = true;
    Promise.all([listVaultAudit(), countLegacyPasswords()]).then(([a, l]) => {
      if (!live) return;
      setRows(a);
      setLegacy(l);
    });
    return () => {
      live = false;
    };
  }, []);

  function moveAll() {
    if (!window.confirm("Move every password still stored in MagnetOS into Vaultwarden? This clears them from MagnetOS.")) return;
    startMoving(async () => {
      const res = await moveAllCredentialsToVault();
      setSkipped(res.skipped);
      toast.success(`Moved ${res.moved} password${res.moved === 1 ? "" : "s"} from ${res.projects} project${res.projects === 1 ? "" : "s"}`);
      await load();
    });
  }

  return (
    <div className="space-y-4">
      {legacy && legacy.passwords > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl px-4 py-3 bg-amber-500/[0.08] ring-1 ring-inset ring-amber-500/20">
          <div className="flex items-center gap-2.5 text-[12.5px] text-amber-700 dark:text-amber-300">
            <ShieldAlert className="h-4 w-4 shrink-0" />
            <span>
              {legacy.passwords} password{legacy.passwords === 1 ? "" : "s"} in {legacy.projects} project{legacy.projects === 1 ? "" : "s"} still
              stored in MagnetOS.
            </span>
          </div>
          <Button size="sm" variant="outline" className="h-8" disabled={moving} onClick={moveAll}>
            {moving && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
            Move all to vault
          </Button>
        </div>
      )}
      {skipped.length > 0 && (
        <div className="rounded-2xl border border-border/60 px-4 py-3 text-[12.5px]">
          <p className="font-semibold">Skipped</p>
          <ul className="mt-1.5 space-y-1 text-muted-foreground">
            {skipped.map((s) => (
              <li key={s.projectId || s.reason}>
                {s.name || "—"}: {s.reason}
              </li>
            ))}
          </ul>
        </div>
      )}

      {rows === null ? (
        <div className="flex justify-center py-14">
          <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
        </div>
      ) : rows.length === 0 ? (
        <Empty icon={ScrollText} title="No vault activity yet" sub="Saves, reveals and moves show up here." />
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-border/60 max-h-[70vh]">
          <table className="w-full min-w-[720px] text-[12.5px]">
            <thead className="sticky top-0 z-10 bg-card">
              <tr>
                <th className={TH}>When</th>
                <th className={TH}>Who</th>
                <th className={TH}>Action</th>
                <th className={TH}>Collection</th>
                <th className={TH}>Source</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className="border-t border-border/50">
                  <td className={`${TD} whitespace-nowrap tabular-nums text-muted-foreground`}>{format(new Date(r.createdAt), "MMM d, h:mm a")}</td>
                  <td className={TD}>
                    {r.userName ?? "System"} <span className="text-muted-foreground">· {r.role.toLowerCase()}</span>
                  </td>
                  <td className={TD}>
                    <Chip className={ACTION_CHIP[r.action]}>{r.action.toLowerCase()}</Chip>
                  </td>
                  <td className={`${TD} text-muted-foreground`}>{r.collectionName ?? "—"}</td>
                  <td className={`${TD} text-muted-foreground`}>{r.source}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
