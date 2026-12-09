// Public: the page someone opens from an agency invite link. No login; the
// link is the permission. Agency-facing: shows only the agency's brand name,
// never the platform's or Magnet's. Opening it never uses the invite
// (findOpenInvite); only the Join button does, through the "agency-invite"
// sign-in. src/proxy.ts serves /join/* with no-store and noindex.
import type { Metadata } from "next";
import type { ReactNode } from "react";
import { CircleAlert, UserPlus } from "lucide-react";
import { findOpenInvite } from "@/lib/agencies/invites";
import { cn } from "@/lib/utils";
import { JoinButton } from "./JoinButton";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Join your team", robots: { index: false, follow: false } };

function JoinShell({ tone, title, children }: { tone: "ready" | "problem"; title: string; children: ReactNode }) {
  const Icon = tone === "ready" ? UserPlus : CircleAlert;
  return (
    <main className="flex h-dvh overflow-y-auto bg-background px-4 py-10 text-foreground">
      <div className="m-auto w-full max-w-md rounded-2xl border border-border/60 bg-card p-8 shadow-xs">
        <span
          className={cn(
            "flex h-11 w-11 items-center justify-center rounded-xl ring-1 ring-inset",
            tone === "ready"
              ? "bg-primary/12 text-primary ring-primary/25"
              : "bg-amber-500/12 text-amber-600 ring-amber-500/25 dark:text-amber-300",
          )}
        >
          <Icon className="h-5 w-5" />
        </span>
        <h1 className="mt-5 text-xl font-bold tracking-tight">{title}</h1>
        <div className="mt-2 space-y-4 text-sm leading-relaxed text-muted-foreground">{children}</div>
      </div>
    </main>
  );
}

export default async function JoinPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const invite = await findOpenInvite(token);
  if (!invite) {
    return (
      <JoinShell tone="problem" title="This invite is no longer active.">
        <p>It has expired, been used already, or been replaced by a newer one. Ask for a new invite.</p>
      </JoinShell>
    );
  }
  return (
    <JoinShell tone="ready" title={`Join ${invite.agencyName}`}>
      <p>You&apos;ve been invited to join {invite.agencyName}&apos;s team.</p>
      <JoinButton token={token} />
      <p className="text-xs">This invite works once and expires 7 days after it was sent.</p>
    </JoinShell>
  );
}
