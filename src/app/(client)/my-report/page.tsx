import { cache } from "react";
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { auth, clientAuth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { ClientReportView } from "@/components/client-report/ClientReportView";
import { NotActive } from "@/components/client-report/NotActive";
import { pickView, reportLink, type LinkFor } from "@/components/client-report/views";
import { SignOutButton } from "@/components/client-report/SignOutButton";
import { getClientReport, getLiveClientReport, lastMonths, pickMonth } from "@/lib/reports/client-report";
import { loadReportAnalytics } from "@/lib/reports/live-analytics";

// A signed-in CLIENT user's own report (spec §5.5). Same view as /r/<token>. The client comes from
// the user's own projects (Project.clientUsers -> ClientAccount); ?client= must be one of them (404
// otherwise) and the agency id is read from that client row, never from the query. No platform brand.

export const dynamic = "force-dynamic";

type Props = { searchParams: Promise<{ client?: string | string[]; month?: string | string[]; view?: string | string[]; source?: string | string[]; window?: string | string[]; print?: string | string[] }> };

export const metadata: Metadata = {
  title: "Report",
  description: "Monthly results",
  robots: { index: false, follow: false },
};

const myClients = cache(async (userId: string) => {
  const projects = await prisma.project.findMany({
    where: { clientUsers: { some: { id: userId } }, clientAccountId: { not: null } },
    select: { clientAccount: { select: { id: true, agencyId: true, businessName: true } } },
  });
  const byId = new Map<string, { id: string; agencyId: string; businessName: string }>();
  for (const p of projects) if (p.clientAccount) byId.set(p.clientAccount.id, p.clientAccount);
  return [...byId.values()].sort((a, b) => a.businessName.localeCompare(b.businessName) || a.id.localeCompare(b.id));
});

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <main className="flex h-screen flex-col items-center justify-center gap-4 bg-background px-6 text-center text-foreground">
      {children}
      <SignOutButton />
    </main>
  );
}

export default async function MyReportPage({ searchParams }: Props) {
  // clientAuth() re-reads the user, so a deactivated client is sent to sign-in at once.
  const me = await clientAuth();
  if (!me) {
    if ((await auth())?.user) redirect("/dashboard");
    redirect("/client-login");
  }

  const clients = await myClients(me.userId);
  const sp = await searchParams;
  const requested = typeof sp.client === "string" ? sp.client : undefined;
  const month = typeof sp.month === "string" ? sp.month : undefined;

  if (clients.length === 0) {
    return (
      <Shell>
        <p className="text-sm text-muted-foreground">No report yet. Ask your agency.</p>
      </Shell>
    );
  }

  let chosen = clients.length === 1 ? clients[0] : undefined;
  if (requested !== undefined) {
    chosen = clients.find((c) => c.id === requested);
    if (!chosen) notFound();
  }

  if (!chosen) {
    return (
      <Shell>
        <h1 className="text-lg font-semibold">Choose a report</h1>
        <ul className="w-full max-w-sm space-y-2">
          {clients.map((c) => (
            <li key={c.id}>
              <a href={`/my-report?client=${encodeURIComponent(c.id)}`} className="block rounded-xl border border-border bg-card px-4 py-3 text-sm font-medium hover:bg-muted">
                {c.businessName}
              </a>
            </li>
          ))}
        </ul>
      </Shell>
    );
  }

  const clientId = chosen.id;
  const view = pickView(sp.view);
  // Load inside the try, render outside it (react-hooks/error-boundaries).
  let report: Awaited<ReturnType<typeof getClientReport>>;
  let analytics: Awaited<ReturnType<typeof loadReportAnalytics>>;
  try {
    // agencyId comes from the client row above, never from the request.
    // No month, or month=now: this month so far; a past month: that month's report.
    // The live analytics (Analytics view and PDF only) load alongside; they never throw.
    [report, analytics] = await Promise.all([
      month === undefined || month === "now"
        ? getLiveClientReport(chosen.agencyId, clientId)
        : getClientReport(chosen.agencyId, clientId, pickMonth(month, lastMonths())),
      loadReportAnalytics(chosen.agencyId, clientId, view, sp),
    ]);
  } catch (err) {
    console.error("[my-report] load failed", err instanceof Error ? err.message : "error");
    return <NotActive />;
  }
  const multi = clients.length > 1;
  const linkFor: LinkFor = (p) => reportLink(p, multi ? { client: clientId } : {});
  return (
    <ClientReportView
      report={report}
      view={view}
      linkFor={linkFor}
      analytics={analytics}
      print={sp.print === "1" && view === "all"}
      footer={
        <>
          {multi && (
            <a href="/my-report" className="flex min-h-[44px] items-center text-sm text-muted-foreground underline underline-offset-2 hover:text-foreground">
              Choose another report
            </a>
          )}
          <SignOutButton />
        </>
      }
    />
  );
}
