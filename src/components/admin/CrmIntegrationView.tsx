"use client";

// Admin UI for the HighLevel integration. Two states:
//
//  1. Not configured — env vars missing. Render a setup checklist so the
//     admin knows exactly which keys to drop into `.env.local`.
//
//  2. Configured — show the install button and a table of connected
//     sub-accounts. When an Agency row exists, surfaces a "Sync from
//     HighLevel" button that fans out into per-sub-account tokens.

import { useMemo, useState, useTransition } from "react";
import {
  ArrowUpRight,
  Building2,
  CheckCircle2,
  Link2Off,
  Plug,
  RefreshCw,
  Search,
  ShieldAlert,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { disconnectLocation, syncSubAccountsFromAgency } from "@/actions/crm";
import { cn } from "@/lib/utils";
import type { ConnectedLocationView } from "@/lib/crm/types";
import type { FanoutResult } from "@/lib/crm/fanout";

type Props = {
  configured: boolean;
  installUrl: string | null;
  locations: ConnectedLocationView[];
  flashStatus: "success" | "error" | null;
  flashMessage: string | null;
};

export function CrmIntegrationView({
  configured,
  installUrl,
  locations,
  flashStatus,
  flashMessage,
}: Props) {
  return (
    <div className="space-y-6">
      {flashStatus && flashMessage && (
        <FlashBanner status={flashStatus} message={flashMessage} />
      )}

      {!configured ? (
        <UnconfiguredCard />
      ) : (
        <>
          {locations.length > 0 && <StatsRow locations={locations} />}
          <InstallCard installUrl={installUrl!} hasAny={locations.length > 0} />
          <AgencySyncCard locations={locations} />
          {locations.length > 0 && <ConnectionsTable locations={locations} />}
        </>
      )}
    </div>
  );
}

/** Two-stat headline above the install card. "Connected" is every row;
 *  "Linked" is the subset that's wired to at least one MagnetOS Project
 *  or AI Agents Client — i.e., rows actually doing useful work. The gap
 *  between these two numbers is the admin's onboarding backlog. */
function StatsRow({ locations }: { locations: ConnectedLocationView[] }) {
  const connected = locations.length;
  const linked = locations.filter(
    (l) => l.projectCount > 0 || l.clientCount > 0
  ).length;
  const unlinked = connected - linked;

  return (
    <div className="grid grid-cols-2 gap-3">
      <StatTile
        label="Connected"
        value={connected}
        sub="sub-accounts with OAuth tokens stored"
        tone="primary"
      />
      <StatTile
        label="Linked"
        value={linked}
        sub={
          unlinked === 0
            ? "all connections wired to projects or clients"
            : `${unlinked} not yet wired to a project or client`
        }
        tone="emerald"
      />
    </div>
  );
}

function StatTile({
  label,
  value,
  sub,
  tone,
}: {
  label: string;
  value: number;
  sub: string;
  tone: "primary" | "emerald";
}) {
  // Static class strings (not interpolated) so Tailwind's JIT extractor
  // picks them up. Two named tones — extend by adding to the literal map.
  const glow =
    tone === "primary"
      ? "bg-primary/15"
      : "bg-emerald-500/15";
  const numberText =
    tone === "primary"
      ? "text-primary"
      : "text-emerald-500 dark:text-emerald-400";

  return (
    <div className="relative overflow-hidden rounded-xl border border-border/60 bg-card p-4 shadow-xs">
      <div
        className={cn(
          "pointer-events-none absolute -top-12 -right-12 h-32 w-32 rounded-full blur-3xl opacity-60",
          glow
        )}
      />
      <p className="text-[10.5px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">
        {label}
      </p>
      <p className={cn("mt-1.5 text-3xl font-bold tabular-nums", numberText)}>
        {value}
      </p>
      <p className="text-[11.5px] text-muted-foreground mt-1.5">{sub}</p>
    </div>
  );
}

/** Shown when at least one Agency row exists. Lets the admin fan out
 *  from any agency install into per-sub-account token rows. Hidden when
 *  no agency token is present — the admin has to install at the agency
 *  level first. */
function AgencySyncCard({ locations }: { locations: ConnectedLocationView[] }) {
  const agencyRows = locations.filter((l) => l.userType === "Company");
  const [pending, startTransition] = useTransition();
  const [result, setResult] = useState<FanoutResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  // No agency row → nothing to fan out from. We keep the card visible
  // anyway with an explanatory empty state so admins discover the
  // capability before they install at the agency level.
  if (agencyRows.length === 0) {
    return (
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Building2 className="h-5 w-5 text-muted-foreground" />
            Bulk sync from agency
          </CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-sm text-muted-foreground">
            To fan out tokens for every sub-account in one click, install
            MagnetOS at the <strong>agency</strong> level (not sub-account).
            That gives us a company-scoped token we can use to mint
            per-sub-account tokens via the <code className="font-mono text-xs">oauth.write</code> scope.
          </p>
          <p className="text-sm text-muted-foreground mt-2">
            Currently {locations.length === 0 ? "no" : `${locations.length}`} sub-account{locations.length === 1 ? "" : "s"} connected via per-location installs.
          </p>
        </CardContent>
      </Card>
    );
  }

  const handleSync = (agencyLocationId: string) => {
    setError(null);
    setResult(null);
    startTransition(async () => {
      try {
        const r = await syncSubAccountsFromAgency(agencyLocationId);
        setResult(r);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      }
    });
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Building2 className="h-5 w-5 text-primary" />
          Bulk sync from agency
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="text-sm text-muted-foreground">
          Enumerates every sub-account that has MagnetOS installed, mints
          a token for each, and upserts a row. Idempotent — safe to re-run
          when new sub-accounts onboard.
        </p>

        {agencyRows.map((row) => (
          <div
            key={row.locationId}
            className="flex items-center justify-between gap-3 rounded-lg border border-border/60 bg-muted/20 p-3"
          >
            <div className="min-w-0">
              <p className="text-sm font-medium truncate">
                {row.name ?? "(unnamed agency)"}
              </p>
              <p className="text-[11px] text-muted-foreground font-mono truncate">
                Company {row.companyId ?? row.locationId}
              </p>
            </div>
            <Button
              size="sm"
              onClick={() => handleSync(row.locationId)}
              disabled={pending}
            >
              <RefreshCw
                className={cn(
                  "h-3.5 w-3.5 mr-1.5",
                  pending && "animate-spin"
                )}
              />
              {pending ? "Syncing…" : "Sync sub-accounts"}
            </Button>
          </div>
        ))}

        {result && <FanoutResultPanel result={result} />}
        {error && (
          <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-sm text-rose-700 dark:text-rose-300">
            {error}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

/** Renders the post-sync summary — count upserted + collapsible per-row
 *  failure list. */
function FanoutResultPanel({ result }: { result: FanoutResult }) {
  return (
    <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 text-sm space-y-2">
      <div className="flex items-center gap-2 text-emerald-700 dark:text-emerald-300">
        <CheckCircle2 className="h-4 w-4" />
        <span className="font-semibold">
          Synced {result.upserted} of {result.totalReported} sub-account
          {result.totalReported === 1 ? "" : "s"}
        </span>
      </div>
      {result.failures.length > 0 && (
        <details className="text-xs text-muted-foreground">
          <summary className="cursor-pointer hover:text-foreground">
            {result.failures.length} failure
            {result.failures.length === 1 ? "" : "s"} — click to expand
          </summary>
          <ul className="mt-1.5 ml-4 space-y-0.5 font-mono text-[11px]">
            {result.failures.map((f) => (
              <li key={f.locationId}>
                <span className="text-muted-foreground">{f.locationId}</span>:{" "}
                <span className="text-rose-500">{f.reason}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

/** Inline alert at the top of the page after the OAuth callback redirects. */
function FlashBanner({
  status,
  message,
}: {
  status: "success" | "error";
  message: string;
}) {
  const isOk = status === "success";
  return (
    <div
      className={cn(
        "rounded-xl border p-4 text-sm flex items-start gap-3",
        isOk
          ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
          : "border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300"
      )}
    >
      {isOk ? (
        <CheckCircle2 className="h-4 w-4 mt-0.5 shrink-0" />
      ) : (
        <ShieldAlert className="h-4 w-4 mt-0.5 shrink-0" />
      )}
      <div className="leading-relaxed">{message}</div>
    </div>
  );
}

/** Shown when env vars aren't set — gives a checklist instead of a button. */
function UnconfiguredCard() {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <ShieldAlert className="h-5 w-5 text-amber-500" />
          Not configured
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        <p className="text-muted-foreground">
          Add the following to your <code className="font-mono">.env.local</code>{" "}
          and restart the server:
        </p>
        <pre className="rounded-lg bg-muted/40 border border-border/60 p-3 text-[12px] font-mono overflow-x-auto">
{`GHL_CLIENT_ID="..."
GHL_CLIENT_SECRET="..."
GHL_WEBHOOK_SECRET="..."        # set later when wiring webhooks
NEXT_PUBLIC_APP_URL="https://your-domain"`}
        </pre>
        <p className="text-muted-foreground">
          Get the Client ID / Secret from{" "}
          <a
            href="https://marketplace.gohighlevel.com/"
            target="_blank"
            rel="noopener noreferrer"
            className="text-primary underline-offset-2 hover:underline"
          >
            marketplace.gohighlevel.com
          </a>{" "}
          → your app → Manage → Secrets.
        </p>
      </CardContent>
    </Card>
  );
}

/** Big-button card that opens the install URL in a new tab. */
function InstallCard({
  installUrl,
  hasAny,
}: {
  installUrl: string;
  hasAny: boolean;
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Plug className="h-5 w-5 text-primary" />
          {hasAny ? "Connect another sub-account" : "Connect HighLevel"}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="text-sm text-muted-foreground">
          Opens the HighLevel consent screen in a new tab. After
          authorizing, you&rsquo;ll be redirected back here.
        </p>
        <Button asChild>
          <a href={installUrl} target="_blank" rel="noopener noreferrer">
            Install on HighLevel
            <ArrowUpRight className="ml-2 h-4 w-4" />
          </a>
        </Button>
      </CardContent>
    </Card>
  );
}

/** List of all GhlLocation rows. Scrollable + searchable since agency
 *  installs routinely hit 100+ rows — a flat list would dominate the
 *  page. Search filters by name OR locationId substring; the header
 *  row + filter input stay sticky/pinned while the body scrolls. */
function ConnectionsTable({
  locations,
}: {
  locations: ConnectedLocationView[];
}) {
  const [filter, setFilter] = useState("");

  const filtered = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return locations;
    return locations.filter(
      (l) =>
        (l.name ?? "").toLowerCase().includes(q) ||
        l.locationId.toLowerCase().includes(q) ||
        (l.companyId ?? "").toLowerCase().includes(q)
    );
  }, [locations, filter]);

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-3 space-y-0">
        <CardTitle>
          Connected sub-accounts
          <span className="ml-2 text-xs font-normal text-muted-foreground">
            {filter
              ? `${filtered.length} of ${locations.length}`
              : `${locations.length} total`}
          </span>
        </CardTitle>
        <div className="relative w-64 max-w-full">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
          <input
            type="search"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="Search name or ID…"
            className="w-full rounded-md border border-border/60 bg-background pl-8 pr-2 py-1.5 text-[13px] outline-none focus:ring-2 focus:ring-primary/40"
          />
        </div>
      </CardHeader>
      <CardContent className="pt-0">
        {/* Scrolling viewport — sticky header keeps column labels visible
            as the body scrolls past. Max ~10 rows visible before scrolling
            kicks in. */}
        <div className="max-h-[480px] overflow-y-auto rounded-md border border-border/60">
          <table className="w-full text-sm">
            <thead className="sticky top-0 z-10 bg-card/95 backdrop-blur supports-[backdrop-filter]:bg-card/80">
              <tr className="text-left text-xs uppercase tracking-wide text-muted-foreground border-b border-border/60">
                <th className="py-2 px-3">Location</th>
                <th className="py-2 px-3">Linked to</th>
                <th className="py-2 px-3">Installed</th>
                <th className="py-2 px-3">Last sync</th>
                <th className="py-2 px-3" />
              </tr>
            </thead>
            <tbody>
              {filtered.length === 0 ? (
                <tr>
                  <td
                    colSpan={5}
                    className="py-8 text-center text-sm text-muted-foreground"
                  >
                    {filter
                      ? `No matches for "${filter}"`
                      : "No connections yet"}
                  </td>
                </tr>
              ) : (
                filtered.map((loc) => (
                  <ConnectionRow key={loc.id} location={loc} />
                ))
              )}
            </tbody>
          </table>
        </div>
      </CardContent>
    </Card>
  );
}

function ConnectionRow({ location }: { location: ConnectedLocationView }) {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function handleDisconnect() {
    setError(null);
    startTransition(async () => {
      try {
        await disconnectLocation(location.locationId);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      }
    });
  }

  return (
    <tr className="border-t border-border/60">
      <td className="py-3 px-3">
        <div className="flex items-center gap-2 flex-wrap">
          <div className="font-medium">
            {location.name || (
              <span className="text-muted-foreground">(unnamed)</span>
            )}
          </div>
          {location.userType === "Company" && (
            <Badge
              variant="secondary"
              className="text-[10px] gap-1 bg-primary/12 text-primary border-primary/20"
            >
              <Building2 className="h-2.5 w-2.5" />
              Agency
            </Badge>
          )}
        </div>
        <div className="text-[11px] text-muted-foreground font-mono">
          {location.locationId}
        </div>
      </td>
      <td className="py-3 px-3">
        <div className="flex flex-wrap gap-1.5">
          {location.projectCount > 0 && (
            <Badge variant="secondary">
              {location.projectCount} project
              {location.projectCount === 1 ? "" : "s"}
            </Badge>
          )}
          {location.clientCount > 0 && (
            <Badge variant="secondary">
              {location.clientCount} client
              {location.clientCount === 1 ? "" : "s"}
            </Badge>
          )}
          {location.projectCount === 0 && location.clientCount === 0 && (
            <span className="text-muted-foreground text-xs">
              not linked yet
            </span>
          )}
        </div>
      </td>
      <td className="py-3 pr-4 text-muted-foreground text-xs">
        {new Date(location.installedAt).toLocaleDateString()}
      </td>
      <td className="py-3 pr-4 text-muted-foreground text-xs">
        {location.lastSyncAt
          ? new Date(location.lastSyncAt).toLocaleString()
          : "—"}
      </td>
      <td className="py-3 pr-4 text-right">
        <AlertDialog>
          <AlertDialogTrigger asChild>
            <Button variant="ghost" size="sm" disabled={pending}>
              <Link2Off className="h-3.5 w-3.5 mr-1.5" />
              Disconnect
            </Button>
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>
                Disconnect {location.name || location.locationId}?
              </AlertDialogTitle>
              <AlertDialogDescription>
                Tokens for this sub-account will be deleted. Any project or
                client wired to it loses the CRM linkage (they keep working
                otherwise). You can always re-install from HighLevel.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Cancel</AlertDialogCancel>
              <AlertDialogAction
                onClick={handleDisconnect}
                className="bg-rose-600 hover:bg-rose-700"
              >
                Disconnect
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
        {error && (
          <div className="text-[11px] text-rose-500 mt-1">{error}</div>
        )}
      </td>
    </tr>
  );
}
