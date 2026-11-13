// Public: the page an agency opens from a sign-in link. No login; the link is the permission.
import type { Metadata } from "next";
import { Button } from "@/components/ui/button";
import { findOpenSignInLink, hasWorkingConnection } from "@/lib/agencies/sign-in-links";
import { ConnectShell } from "../ConnectShell";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Connect your Google account", robots: { index: false, follow: false } };

const WHAT: Record<string, { account: string; why: string }> = {
  GOOGLE_GBP: {
    account: "Google Business Profile",
    why: "so we can manage your clients' Business Profiles: posts, reviews and photos.",
  },
  GOOGLE_ADS: {
    account: "Google Ads manager account",
    why: "so we can handle your clients' Local Services Ads leads and replies.",
  },
};

export default async function ConnectGooglePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const link = await findOpenSignInLink(token);

  if (!link) {
    return (
      <ConnectShell tone="problem" title="This link no longer works">
        <p>It has expired, been used already, or been replaced by a newer one. Ask your contact for a new link.</p>
      </ConnectShell>
    );
  }

  const what = WHAT[link.service];
  if (await hasWorkingConnection(link.agencyId, link.service)) {
    return (
      <ConnectShell tone="done" title="Already connected">
        <p>{link.agencyName}&apos;s {what.account} is connected. There&apos;s nothing more to do.</p>
      </ConnectShell>
    );
  }

  return (
    <ConnectShell tone="ready" title={`Connect ${link.agencyName}'s ${what.account}`}>
      <p>Sign in with the Google account that manages your clients, {what.why}</p>
      <p>Google will show what access is being requested. You can remove it any time from your Google account.</p>
      <form action="/api/integrations/google/link" method="get" className="pt-2">
        <input type="hidden" name="t" value={token} />
        <Button type="submit" className="w-full">Sign in with Google</Button>
      </form>
      <p className="text-xs">This link works once and expires 7 days after it was sent.</p>
    </ConnectShell>
  );
}
