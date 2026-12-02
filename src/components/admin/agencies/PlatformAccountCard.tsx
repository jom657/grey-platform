"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { AlertTriangle, CheckCircle2, Globe, Loader2, Unplug } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card } from "@/components/ui/card";
import { disconnectPlatformAccount, type PlatformAccountView } from "@/actions/platform-connections";
import { savePlatformAdsManagerAction } from "@/actions/platform-ads";
import { SectionHeader } from "./SectionHeader";

const RESULT: Record<string, { ok: boolean; text: string }> = {
  connected: { ok: true, text: "Platform Google account connected." },
  wrong_account: { ok: false, text: "That Google account can't be the platform account. Sign in with the platform address." },
  not_configured: { ok: false, text: "The platform Google client isn't set up (PLATFORM_GOOGLE_CLIENT_ID / SECRET)." },
  error: { ok: false, text: "Connecting the platform Google account failed. Try again." },
};

/**
 * The platform grey account (spec §6.5): GBP, Drive and email for every agency
 * that hasn't connected its own login. ADMIN only.
 */
export function PlatformAccountCard({ account, result }: { account: PlatformAccountView; result?: string | null }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const banner = result ? RESULT[result] : undefined;

  function disconnect() {
    if (!confirm("Disconnect the platform Google account? Agencies without their own login stop GBP, Drive and email until it's connected again.")) return;
    start(async () => {
      const r = await disconnectPlatformAccount();
      if (!r.ok) toast.error(r.error);
      else router.refresh();
    });
  }

  const connected = account.status === "CONNECTED";
  const broken = account.status === "BROKEN";

  return (
    <Card className="overflow-hidden p-0">
      <SectionHeader
        icon={Globe}
        title="Platform Google account"
        subtitle="Used for GBP, Drive and email for agencies that haven't connected their own login."
      />
      <div className="flex flex-col gap-4 px-5 py-4">
        {banner && (
          <p className={banner.ok ? "text-sm text-emerald-600 dark:text-emerald-400" : "text-sm text-destructive"}>
            {banner.text}
          </p>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            {account.status ? (
              <>
                <p className="truncate text-sm font-medium text-foreground">{account.accountEmail ?? "Unknown account"}</p>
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
                {broken && account.lastError && <p className="mt-1 text-xs text-muted-foreground">{account.lastError}</p>}
              </>
            ) : (
              <p className="text-sm text-muted-foreground">
                Not connected. Agencies without their own Google login can&apos;t use GBP, Drive or email until it is.
              </p>
            )}
            {!account.configured && (
              <p className="mt-1 text-xs text-muted-foreground">
                Set PLATFORM_GOOGLE_CLIENT_ID and PLATFORM_GOOGLE_CLIENT_SECRET to connect.
              </p>
            )}
          </div>

          <div className="flex shrink-0 gap-2">
            <Button asChild size="sm" variant={connected ? "outline" : "default"} disabled={!account.configured}>
              <a
                href={account.configured ? "/api/integrations/platform-google/connect" : undefined}
                aria-disabled={!account.configured}
                className={account.configured ? undefined : "pointer-events-none opacity-50"}
              >
                {account.status ? "Reconnect" : "Connect"}
              </a>
            </Button>
            {account.status && (
              <Button size="sm" variant="outline" onClick={disconnect} disabled={pending}>
                {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Unplug className="h-4 w-4" />}
                Disconnect
              </Button>
            )}
          </div>
        </div>

        {connected && <AdsManagerForm current={account.adsManagerId} />}
      </div>
    </Card>
  );
}

/** The grey Google Ads manager (spec §6.1 "Grey Ads"): clients accept link requests from it. */
function AdsManagerForm({ current }: { current: string | null }) {
  const router = useRouter();
  const [value, setValue] = useState(current ?? "");
  const [pending, start] = useTransition();

  function save(e: React.FormEvent) {
    e.preventDefault();
    start(async () => {
      const r = await savePlatformAdsManagerAction(value);
      if (!r.ok) toast.error(r.error);
      else {
        toast.success("Ads manager saved");
        router.refresh();
      }
    });
  }

  return (
    <form onSubmit={save} className="flex flex-col gap-2 border-t border-border/60 pt-4">
      <Label htmlFor="platform-ads-manager" className="text-[13px] font-medium">
        Google Ads manager account
      </Label>
      <p className="text-xs text-muted-foreground">
        The platform&apos;s manager customer id. Clients without their own Ads login accept a link request from it.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <Input
          id="platform-ads-manager"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder="123-456-7890"
          inputMode="numeric"
          className="h-9 w-48 font-mono"
        />
        <Button type="submit" size="sm" disabled={pending || !value.trim()}>
          {pending && <Loader2 className="h-4 w-4 animate-spin" />}
          Save
        </Button>
        {current && <span className="text-xs text-muted-foreground">Saved: {current}</span>}
      </div>
    </form>
  );
}
