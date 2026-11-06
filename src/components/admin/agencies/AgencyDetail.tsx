"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, Check, Copy } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  deleteAgency,
  disconnectAgencyService,
  saveCallrailConnection,
  saveWhatsappConnection,
  updateAgency,
  type AgencyDetail,
} from "@/actions/agencies";
import type { AgencyService } from "@/lib/agencies/constants";
import { AgencyFeatures } from "./AgencyFeatures";
import { AgencyKindPill } from "./AgencyKindPill";

type ServiceRow = {
  service: AgencyService;
  title: string;
  usedFor: string;
  secretLabel?: string;
  save?: (agencyId: string, secret: string) => Promise<{ ok: true } | { ok: false; error: string }>;
};

const SERVICES: ServiceRow[] = [
  {
    service: "WHATSAPP",
    title: "WhatsApp number",
    usedFor: "Lead messages to client groups. Use the number already in those groups.",
    secretLabel: "Whapi channel token",
    save: saveWhatsappConnection,
  },
  {
    service: "CALLRAIL",
    title: "CallRail",
    usedFor: "Call leads",
    secretLabel: "CallRail API key",
    save: saveCallrailConnection,
  },
  { service: "GOOGLE_GBP", title: "Google login", usedFor: "GBP posts, reviews, photos" },
  { service: "GOOGLE_ADS", title: "Google Ads manager account", usedFor: "LSA leads and auto-replies" },
];

function CopyUrl({ url }: { url: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="mt-2 flex items-center gap-2">
      <Input readOnly value={url} className="h-8 font-mono text-xs" aria-label="Webhook URL" />
      <Button
        type="button"
        size="sm"
        variant="outline"
        onClick={async () => {
          await navigator.clipboard.writeText(url);
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        }}
      >
        {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
      </Button>
    </div>
  );
}

function StatusPill({ broken, connected }: { broken: boolean; connected: boolean }) {
  return (
    <span
      className={
        "inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset " +
        (broken
          ? "bg-rose-500/12 text-rose-600 ring-rose-500/25 dark:text-rose-300"
          : connected
            ? "bg-emerald-500/12 text-emerald-600 ring-emerald-500/25 dark:text-emerald-300"
            : "bg-muted text-muted-foreground ring-border")
      }
    >
      {broken ? "Needs reconnecting" : connected ? "Connected" : "Not connected"}
    </span>
  );
}

const GOOGLE_RESULT: Record<string, { ok: boolean; text: string }> = {
  connected: { ok: true, text: "Google login connected." },
  error: { ok: false, text: "Google sign-in didn't finish, so nothing was saved. Try again." },
  not_configured: { ok: false, text: "Google sign-in isn't set up in this environment." },
};

function ServiceCard({ agencyId, row, connection }: {
  agencyId: string;
  row: ServiceRow;
  connection: AgencyDetail["connections"][number] | undefined;
}) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [secret, setSecret] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function connect(e: React.FormEvent) {
    e.preventDefault();
    if (!row.save) return;
    setError(null);
    start(async () => {
      const r = await row.save!(agencyId, secret);
      if (!r.ok) {
        setError(r.error);
        return;
      }
      setSecret("");
      setEditing(false);
      router.refresh();
    });
  }

  function disconnect() {
    if (!window.confirm(`Disconnect ${row.title}? Work that needs it stops until you reconnect.`)) return;
    start(async () => {
      await disconnectAgencyService(agencyId, row.service);
      router.refresh();
    });
  }

  const broken = connection?.status === "BROKEN";

  return (
    <div className="border-b border-border/40 p-4 last:border-0">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-medium">{row.title}</p>
          <p className="text-xs text-muted-foreground">{row.usedFor}</p>
          {connection?.label && <p className="mt-0.5 text-xs">{connection.label}</p>}
          {broken && connection?.lastError && (
            <p className="mt-0.5 text-xs text-destructive">{connection.lastError}</p>
          )}
        </div>
        <div className="flex items-center gap-2">
          {!row.save ? (
            <>
              <StatusPill broken={broken} connected={!!connection} />
              <Button type="button" size="sm" variant="outline" onClick={() => setEditing((v) => !v)}>
                {connection ? "Reconnect" : "Connect Google"}
              </Button>
              {connection && (
                <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={disconnect}>
                  Disconnect
                </Button>
              )}
            </>
          ) : (
            <>
              <span
                className={
                  "inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset " +
                  (broken
                    ? "bg-rose-500/12 text-rose-600 ring-rose-500/25 dark:text-rose-300"
                    : connection
                      ? "bg-emerald-500/12 text-emerald-600 ring-emerald-500/25 dark:text-emerald-300"
                      : "bg-muted text-muted-foreground ring-border")
                }
              >
                {broken ? "Needs reconnecting" : connection ? "Connected" : "Not connected"}
              </span>
              <Button type="button" size="sm" variant="outline" onClick={() => setEditing((v) => !v)}>
                {connection ? "Replace" : "Connect"}
              </Button>
              {connection && (
                <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={disconnect}>
                  Disconnect
                </Button>
              )}
            </>
          )}
        </div>
      </div>

      {editing && !row.save && (
        <form action="/api/integrations/google/connect" method="get" className="mt-3 flex flex-wrap items-end gap-2">
          <input type="hidden" name="agencyId" value={agencyId} />
          <input type="hidden" name="service" value={row.service} />
          {row.service === "GOOGLE_ADS" && (
            <div className="min-w-64 flex-1 space-y-1.5">
              <Label htmlFor="manager-customer-id">Google Ads manager account ID</Label>
              <Input id="manager-customer-id" name="managerCustomerId" placeholder="123-456-7890" required />
            </div>
          )}
          <Button type="submit">Sign in with Google</Button>
          <p className="w-full text-xs text-muted-foreground">
            Sign in with the agency&apos;s own login, never a Magnet Marketing one.
          </p>
        </form>
      )}

      {editing && row.save && (
        <form onSubmit={connect} className="mt-3 flex flex-wrap items-end gap-2">
          <div className="min-w-64 flex-1 space-y-1.5">
            <Label htmlFor={`secret-${row.service}`}>{row.secretLabel}</Label>
            <Input
              id={`secret-${row.service}`}
              type="password"
              autoComplete="off"
              value={secret}
              onChange={(e) => setSecret(e.target.value)}
            />
          </div>
          <Button type="submit" disabled={pending || !secret.trim()}>
            {pending ? "Checking..." : "Save"}
          </Button>
        </form>
      )}
      {error && <p className="mt-2 text-sm text-destructive">{error}</p>}

      {connection?.webhookUrl && (
        <div className="mt-3">
          <p className="text-xs text-muted-foreground">
            Webhook URL. Add it in {row.title === "CallRail" ? "CallRail" : "Whapi"} for this account.
          </p>
          <CopyUrl url={connection.webhookUrl} />
        </div>
      )}
    </div>
  );
}

export function AgencyDetailView({ agency }: { agency: AgencyDetail }) {
  const router = useRouter();
  const [name, setName] = useState(agency.name);
  const [brandName, setBrandName] = useState(agency.brandName);
  const [reportEmail, setReportEmail] = useState(agency.reportEmail ?? "");
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const isHouse = agency.kind === "HOUSE";
  const googleResult = GOOGLE_RESULT[useSearchParams().get("google") ?? ""];

  function save(e: React.FormEvent) {
    e.preventDefault();
    setMessage(null);
    start(async () => {
      const r = await updateAgency(agency.id, { name, brandName, reportEmail });
      setMessage(r.ok ? { ok: true, text: "Saved" } : { ok: false, text: r.error });
      if (r.ok) router.refresh();
    });
  }

  function remove() {
    if (!window.confirm(`Delete ${agency.name}?`)) return;
    start(async () => {
      const r = await deleteAgency(agency.id);
      if (!r.ok) setMessage({ ok: false, text: r.error });
      else router.push("/admin/agencies");
    });
  }

  return (
    <div className="space-y-6">
      <div>
        <Link
          href="/admin/agencies"
          className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Agencies
        </Link>
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <h1 className="text-2xl font-bold tracking-tight">{agency.name}</h1>
          <AgencyKindPill kind={agency.kind} />
          <span className="text-sm text-muted-foreground tabular-nums">
            {agency._count.clients} {agency._count.clients === 1 ? "client" : "clients"}
          </span>
        </div>
      </div>

      {googleResult && (
        <p className={googleResult.ok ? "text-sm text-muted-foreground" : "text-sm text-destructive"}>
          {googleResult.text}
        </p>
      )}

      <div className="grid items-start gap-6 lg:grid-cols-2">
        <Card className="!py-0">
          <CardHeader className="p-4 pb-0">
            <CardTitle className="text-base">Brand</CardTitle>
          </CardHeader>
          <CardContent className="p-4">
            <form onSubmit={save} className="space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor="agency-name">Agency name</Label>
                <Input id="agency-name" value={name} onChange={(e) => setName(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="agency-brand">Name clients see</Label>
                <Input id="agency-brand" value={brandName} onChange={(e) => setBrandName(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="agency-report">Owner&apos;s report email</Label>
                <Input
                  id="agency-report"
                  type="email"
                  value={reportEmail}
                  onChange={(e) => setReportEmail(e.target.value)}
                />
              </div>
              {message && (
                <p className={message.ok ? "text-sm text-muted-foreground" : "text-sm text-destructive"}>
                  {message.text}
                </p>
              )}
              <div className="flex justify-between pt-2">
                {isHouse ? (
                  <span />
                ) : (
                  <Button type="button" variant="ghost" disabled={pending} onClick={remove}>
                    Delete agency
                  </Button>
                )}
                <Button type="submit" disabled={pending}>
                  Save
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>

        <Card className="!py-0 overflow-hidden">
          <CardHeader className="p-4 pb-3">
            <CardTitle className="text-base">Connected accounts</CardTitle>
          </CardHeader>
          {isHouse ? (
            <CardContent className="p-4 pt-0 text-sm text-muted-foreground">
              Magnet Marketing uses the main settings: WhatsApp and GHL under Settings, and Google logins from
              the server configuration.
            </CardContent>
          ) : (
            SERVICES.map((row) => (
              <ServiceCard
                key={row.service}
                agencyId={agency.id}
                row={row}
                connection={agency.connections.find((c) => c.service === row.service)}
              />
            ))
          )}
        </Card>
      </div>

      {!isHouse && <AgencyFeatures agency={agency} />}

      {agency.leadProblems.length > 0 && (
        <Card className="!py-0 overflow-hidden">
          <CardHeader className="p-4 pb-3">
            <CardTitle className="text-base">Call leads that need a look</CardTitle>
          </CardHeader>
          <table className="w-full text-sm">
            <tbody>
              {agency.leadProblems.map((l) => (
                <tr key={l.id} className="border-t border-border/40">
                  <td className="px-4 py-2.5 font-medium">{l.clientAccount.businessName}</td>
                  <td className="px-4 py-2.5 text-muted-foreground">{l.error ?? l.status}</td>
                  <td className="whitespace-nowrap px-4 py-2.5 text-right tabular-nums text-muted-foreground">
                    {new Date(l.callStartedAt).toLocaleString()}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </div>
  );
}
