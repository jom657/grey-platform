// Public: the page someone opens from a sign-in link (an agency's, or one
// client's own). No login; the link is the permission. Neutral: the platform's
// brand (PLATFORM_NAME), never Magnet's.
import type { Metadata } from "next";
import { Button } from "@/components/ui/button";
import {
  findOpenSignInLink,
  hasWorkingClientConnection,
  hasWorkingConnection,
} from "@/lib/agencies/sign-in-links";
import { ConnectShell } from "../ConnectShell";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Connect your Google account", robots: { index: false, follow: false } };

const AGENCY_WHAT: Record<string, { account: string; why: string }> = {
  GOOGLE_GBP: {
    account: "Google Business Profile",
    why: "so we can manage your clients' Business Profiles: posts, reviews and photos.",
  },
  GOOGLE_ADS: {
    account: "Google Ads manager account",
    why: "so we can handle your clients' Local Services Ads leads and replies.",
  },
  REPORTING: {
    account: "Google Analytics and Search Console",
    why: "so your clients' website visits and search results can be included in their reports. Access is read only.",
  },
};

const CLIENT_WHAT: Record<string, { account: string; why: string }> = {
  GOOGLE_GBP: {
    account: "Google Business Profile",
    why: "so your Business Profile's posts, reviews and photos can be managed for you.",
  },
  GOOGLE_ADS: {
    account: "Google Ads account",
    why: "so your Local Services Ads leads and replies can be handled for you.",
  },
  GOOGLE_GA: {
    account: "Google Analytics",
    why: "so your website's visits can be included in your reports. Access is read only.",
  },
  GOOGLE_GSC: {
    account: "Google Search Console",
    why: "so your search results can be included in your reports. Access is read only.",
  },
};

const EXPIRED = (
  <ConnectShell tone="problem" title="This link no longer works">
    <p>It has expired, been used already, or been replaced by a newer one. Ask your contact for a new link.</p>
  </ConnectShell>
);

export default async function ConnectGooglePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const link = await findOpenSignInLink(token);
  if (!link) return EXPIRED;

  const owner = link.kind === "client" ? link.clientName : link.agencyName;
  const what = (link.kind === "client" ? CLIENT_WHAT : AGENCY_WHAT)[link.service];
  if (!what) return EXPIRED;
  // A reporting link adds a login (one per Google address), so it is never "already connected".
  const connected =
    link.kind === "client"
      ? await hasWorkingClientConnection(link.clientAccountId, link.service)
      : link.service === "REPORTING"
        ? false
        : await hasWorkingConnection(link.agencyId, link.service);
  if (connected) {
    return (
      <ConnectShell tone="done" title="Already connected">
        <p>
          {owner}&apos;s {what.account} is connected. There&apos;s nothing more to do.
        </p>
      </ConnectShell>
    );
  }

  return (
    <ConnectShell tone="ready" title={`Connect ${owner}'s ${what.account}`}>
      <p>
        {link.kind === "client"
          ? `Sign in with the Google account that owns your ${what.account}, ${what.why}`
          : `Sign in with the Google account that manages your clients, ${what.why}`}
      </p>
      <p>Google will show what access is being requested. You can remove it any time from your Google account.</p>
      <form action="/api/integrations/google/link" method="get" className="pt-2">
        <input type="hidden" name="t" value={token} />
        <Button type="submit" className="w-full">Sign in with Google</Button>
      </form>
      <p className="text-xs">This link works once and expires 7 days after it was sent.</p>
    </ConnectShell>
  );
}
