"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { AlertTriangle, CheckCircle2, Loader2, MapPin, Unplug } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { disconnectPlatformGbpAccount, type PlatformAccountView } from "@/actions/platform-connections";
import { SectionHeader } from "./SectionHeader";

const RESULT: Record<string, { ok: boolean; text: string }> = {
  gbp_connected: { ok: true, text: "Platform GBP account connected." },
  gbp_not_configured: { ok: false, text: "The GBP Google client isn't set up (PLATFORM_GBP_CLIENT_ID / SECRET)." },
  gbp_error: { ok: false, text: "Connecting the platform GBP account failed. Try again." },
};

/**
 * The platform GBP account: signs in through the GBP OAuth client (the Cloud
 * project with Business Profile API access). GBP for agencies without their
 * own GBP login uses it before the platform Google account. ADMIN only.
 */
export function PlatformGbpAccountCard({ gbp, result }: { gbp: PlatformAccountView["gbp"]; result?: string | null }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const banner = result ? RESULT[result] : undefined;
  const connected = gbp.status === "CONNECTED";
  const broken = gbp.status === "BROKEN";

  function disconnect() {
    if (!confirm("Disconnect the platform GBP account? GBP for agencies without their own GBP login goes back to the platform Google account.")) return;
    start(async () => {
      const r = await disconnectPlatformGbpAccount();
      if (!r.ok) toast.error(r.error);
      else router.refresh();
    });
  }

  return (
    <Card className="overflow-hidden p-0">
      <SectionHeader
        icon={MapPin}
        title="Platform GBP account"
        subtitle="Used for Google Business Profile for agencies that haven't connected their own GBP login."
      />
      <div className="flex flex-col gap-4 px-5 py-4">
        {banner && (
          <p className={banner.ok ? "text-sm text-emerald-600 dark:text-emerald-400" : "text-sm text-destructive"}>
            {banner.text}
          </p>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            {gbp.status ? (
              <>
                <p className="truncate text-sm font-medium text-foreground">{gbp.accountEmail ?? "Unknown account"}</p>
                <p
                  className={
                    connected
                      ? "mt-1 inline-flex items-center gap-1.5 text-xs font-medium text-emerald-600 dark:text-emerald-400"
                      : "mt-1 inline-flex items-center gap-1.5 text-xs font-medium text-amber-600 dark:text-amber-400"
                  }
                >
                  {connected ? <CheckCircle2 className="h-3.5 w-3.5" /> : <AlertTriangle className="h-3.5 w-3.5" />}
                  {connected ? "Connected" : "Broken: reconnect it"}
                </p>
                {broken && gbp.lastError && <p className="mt-1 text-xs text-muted-foreground">{gbp.lastError}</p>}
              </>
            ) : (
              <p className="text-sm text-muted-foreground">
                Not connected. GBP for agencies without their own GBP login uses the platform Google account.
              </p>
            )}
            {!gbp.configured && (
              <p className="mt-1 text-xs text-muted-foreground">
                Set PLATFORM_GBP_CLIENT_ID and PLATFORM_GBP_CLIENT_SECRET to connect.
              </p>
            )}
          </div>

          <div className="flex shrink-0 gap-2">
            <Button asChild size="sm" variant={connected ? "outline" : "default"} disabled={!gbp.configured}>
              <a
                href={gbp.configured ? "/api/integrations/platform-google/connect?for=gbp" : undefined}
                aria-disabled={!gbp.configured}
                className={gbp.configured ? undefined : "pointer-events-none opacity-50"}
              >
                {gbp.status ? "Reconnect" : "Connect"}
              </a>
            </Button>
            {gbp.status && (
              <Button size="sm" variant="outline" onClick={disconnect} disabled={pending}>
                {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Unplug className="h-4 w-4" />}
                Disconnect
              </Button>
            )}
          </div>
        </div>
      </div>
    </Card>
  );
}
