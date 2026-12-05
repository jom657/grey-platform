import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ArrowLeft, BarChart3, ClipboardList, ExternalLink, FolderOpen, LineChart, Zap } from "lucide-react";
import { portalAuth } from "@/lib/auth";
import { getPortalClient } from "@/lib/portal/clients";
import { getPortalOnboarding } from "@/lib/portal/onboarding";
import { PortalOnboardingForm } from "@/components/portal/PortalOnboardingForm";
import { getPortalAutomations } from "@/lib/portal/automations";
import { PortalAutomations } from "@/components/portal/PortalAutomations";
import { getPortalReport } from "@/lib/portal/reports";
import { PortalReports } from "@/components/portal/PortalReports";
import { getPortalClientAnalytics, parsePortalWindow } from "@/lib/portal/analytics";
import { PortalClientSummary } from "@/components/portal/PortalClientSummary";
import { PortalWindowToggle } from "@/components/portal/PortalWindowToggle";
import { ReportLinkPanel } from "@/components/agency-workspace/ReportLinkPanel";
import { ReportNotes } from "@/components/agency-workspace/ReportNotes";
import { ClientGoalsCard } from "@/components/agency-workspace/ClientGoalsCard";
import { getGoals } from "@/lib/reports/goals";
import { ClientWorkPanel } from "@/components/agency-workspace/ClientWorkPanel";
import { loadWorkPanelData } from "@/lib/reports/work-panel-data";
import { listReportLinks, toLinkRows } from "@/lib/reports/links";
import { listAllReportNotes } from "@/lib/reports/notes";
import { PortalAnalyticsUnavailable } from "@/components/portal/PortalKpiStrip";

export default async function PortalClientPage({
  params,
  searchParams,
}: {
  params: Promise<{ clientId: string }>;
  searchParams: Promise<{ period?: string; window?: string; workMonth?: string }>;
}) {
  const me = await portalAuth();
  if (!me) redirect("/client-login");
  const { clientId } = await params;
  const client = await getPortalClient(me.agencyId, clientId);
  if (!client) notFound();
  const sp = await searchParams;
  const period = sp.period === "week" ? "week" : "month";
  const window = parsePortalWindow(sp.window);
  const [rawLinks, rawNotes, forms, automations, report, analytics, work, goals] = await Promise.all([
    listReportLinks(me.agencyId, client.id),
    listAllReportNotes(me.agencyId, client.id),
    getPortalOnboarding(me.agencyId, clientId),
    getPortalAutomations(me.agencyId, clientId),
    getPortalReport(me.agencyId, clientId, period),
    getPortalClientAnalytics(me.agencyId, clientId, window, { sections: false }),
    loadWorkPanelData(me.agencyId, client.id, sp.workMonth),
    getGoals(me.agencyId, client.id),
  ]);

  const links = toLinkRows(rawLinks);
  const notes = rawNotes.map((n) => ({ id: n.id, month: n.month, body: n.body, createdAt: n.createdAt.toISOString() }));

  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-8 sm:px-6">
      <Link href="/portal" className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="h-4 w-4" />
        All clients
      </Link>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold tracking-tight text-foreground">{client.businessName}</h1>
        {client.driveUrl && (
          <a
            href={client.driveUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-2 rounded-xl border border-border/60 bg-card px-3 py-1.5 text-sm font-medium text-foreground transition-colors hover:bg-muted"
          >
            <FolderOpen className="h-4 w-4 text-primary" />
            Drive folder
            <ExternalLink className="h-3.5 w-3.5 text-muted-foreground" />
          </a>
        )}
      </div>

      {analytics?.state === "unavailable" && (
        <section className="mt-8">
          <PortalAnalyticsUnavailable />
        </section>
      )}

      {analytics?.state === "ready" && (
        <section className="mt-8">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-primary/12 text-primary ring-1 ring-inset ring-primary/20">
                <LineChart className="h-4 w-4" />
              </div>
              <div>
                <h2 className="text-base font-semibold tracking-tight text-foreground">Analytics</h2>
                <p className="text-xs text-muted-foreground">{analytics.windowLabel}</p>
              </div>
            </div>
            <PortalWindowToggle window={window} />
          </div>
          <div className="mt-4">
            <PortalClientSummary clientId={client.id} data={analytics} />
          </div>
        </section>
      )}

      {report && (
        <section className="mt-8">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-primary/12 text-primary ring-1 ring-inset ring-primary/20">
              <BarChart3 className="h-4 w-4" />
            </div>
            <h2 className="text-base font-semibold tracking-tight text-foreground">Reports</h2>
          </div>
          <PortalReports report={report} />
        </section>
      )}

      <div className="mt-10 space-y-6">
        <ReportLinkPanel clientAccountId={client.id} links={links} readOnly={me.preview} />
        <ReportNotes clientAccountId={client.id} notes={notes} readOnly={me.preview} />
        <ClientGoalsCard clientAccountId={client.id} goals={goals} defaultStartedOn={client.createdAt.toISOString().slice(0, 10)} readOnly={me.preview} />
        <ClientWorkPanel
          key={work.month}
          clientAccountId={client.id}
          month={work.month}
          current={work.current}
          previous={work.previous}
          dateRange={work.dateRange}
          items={work.items}
          more={work.more}
          manual={work.manual}
          plan={work.plan}
          readOnly={me.preview}
        />
      </div>

      <section className="mt-10">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-primary/12 text-primary ring-1 ring-inset ring-primary/20">
            <Zap className="h-4 w-4" />
          </div>
          <h2 className="text-base font-semibold tracking-tight text-foreground">Automations</h2>
        </div>
        <PortalAutomations rows={automations ?? []} />
      </section>

      <section className="mt-10">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-primary/12 text-primary ring-1 ring-inset ring-primary/20">
            <ClipboardList className="h-4 w-4" />
          </div>
          <h2 className="text-base font-semibold tracking-tight text-foreground">Onboarding</h2>
        </div>
        {forms ? (
          <PortalOnboardingForm clientId={client.id} forms={forms} />
        ) : (
          <p className="mt-4 rounded-2xl border border-border/60 bg-card px-5 py-8 text-center text-sm text-muted-foreground">
            The onboarding form will appear here once this client is set up.
          </p>
        )}
      </section>
    </div>
  );
}
