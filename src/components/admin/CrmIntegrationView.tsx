"use client";

// Admin UI for the HighLevel integration. Two states:
//
//  1. Not configured — env vars missing. Render a setup checklist so the
//     admin knows exactly which keys to drop into `.env.local`.
//
//  2. Configured — show the install button and a table of connected
//     sub-accounts with disconnect buttons.

import { useState, useTransition } from "react";
import { ArrowUpRight, CheckCircle2, Link2Off, Plug, ShieldAlert } from "lucide-react";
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
import { disconnectLocation } from "@/actions/crm";
import { cn } from "@/lib/utils";
import type { ConnectedLocationView } from "@/lib/crm/types";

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
          <InstallCard installUrl={installUrl!} hasAny={locations.length > 0} />
          {locations.length > 0 && <ConnectionsTable locations={locations} />}
        </>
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

/** List of all GhlLocation rows. */
function ConnectionsTable({
  locations,
}: {
  locations: ConnectedLocationView[];
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Connected sub-accounts</CardTitle>
      </CardHeader>
      <CardContent>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs uppercase tracking-wide text-muted-foreground">
                <th className="py-2 pr-4">Location</th>
                <th className="py-2 pr-4">Linked to</th>
                <th className="py-2 pr-4">Installed</th>
                <th className="py-2 pr-4">Last sync</th>
                <th className="py-2 pr-4" />
              </tr>
            </thead>
            <tbody>
              {locations.map((loc) => (
                <ConnectionRow key={loc.id} location={loc} />
              ))}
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
      <td className="py-3 pr-4">
        <div className="font-medium">
          {location.name || (
            <span className="text-muted-foreground">(unnamed)</span>
          )}
        </div>
        <div className="text-[11px] text-muted-foreground font-mono">
          {location.locationId}
        </div>
      </td>
      <td className="py-3 pr-4">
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
