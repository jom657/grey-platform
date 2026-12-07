import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ArrowLeft, BarChart3, ClipboardList, ExternalLink, Eye, FolderOpen, LineChart, Zap } from "lucide-react";
import { portalAuth } from "@/lib/auth";
import { getPortalClient } from "@/lib/portal/clients";
import { getPortalOnboarding } from "@/lib/portal/onboarding";
import { agencyHasTasks } from "@/lib/agency-tasks/feature";
import { listPortalBoard } from "@/actions/portal-tasks";
import { PortalTaskBoard } from "@/components/portal/tasks/PortalTaskBoard";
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
import { PortalAccountsCard } from "@/components/portal/PortalAccountsCard";
import { ReportDayCard } from "@/components/agency-workspace/ReportDayCard";
import { SetupChecklist } from "@/components/agency-workspace/SetupChecklist";
import { ClientPageTabs, clientTabHref } from "@/components/agency-workspace/ClientPageTabs";
import { clientSetupSteps, loadClientLinkedAccounts, pickClientTab, type ClientTab } from "@/lib/agency-workspace/client-setup";

/** A report with nothing in it (no performance numbers, no work, no highlights) is the same as no report. */
function hasReportContent(r: NonNullable<Awaited<ReturnType<typeof getPortalReport>>>): boolean {
  const w = r.work;
  return (
    r.performance.state === "ready" ||
    r.highlights.length > 0 ||
    w.taskCount > 0 ||
    w.blogPosts.length > 0 ||
    w.photosPublished > 0 ||
    w.seoFixesDone > 0 ||
    w.reviewReplies > 0 ||
    w.gbpPosts > 0 ||
    !!r.reviews
  );
}

const TABS_BASE: ClientTab[] = ["this-month", "results", "setup"];
const TABS_WITH_TASKS: ClientTab[] = ["this-month", "tasks", "results", "setup"];

export default async function PortalClientPage({
  params,
  searchParams,
}: {
  params: Promise<{ clientId: string }>;
  searchParams: Promise<{ period?: string; window?: string; workMonth?: string; tab?: string }>;
}) {
  const me = await portalAuth();
  if (!me) redirect("/client-login");
  const { clientId } = await params;
  const client = await getPortalClient(me.agencyId, clientId);
  if (!client) notFound();
  const sp = await searchParams;
  const period = sp.period === "week" ? "week" : "month";
  const window = parsePortalWindow(sp.window);

  // The checklist needs the links, goal, report day, linked ids and onboarding on every tab.
  const [rawLinks, forms, goals, accounts] = await Promise.all([
    listReportLinks(me.agencyId, client.id),
    getPortalOnboarding(me.agencyId, clientId),
    getGoals(me.agencyId, client.id),
    loadClientLinkedAccounts(me.agencyId, client.id),
  ]);
  const links = toLinkRows(rawLinks);
  const steps = clientSetupSteps({
    linkedIds: accounts.count,
    reportDay: client.reportDay,
    links,
    goal: goals?.goal ?? null,
    onboardingPct: forms?.completion.pct ?? null,
  });
  const tasksOn = await agencyHasTasks(me.agencyId);
  const tab = pickClientTab(sp.tab, steps, tasksOn ? TABS_WITH_TASKS : TABS_BASE);

  // Only what the open tab shows (the work list also feeds the This month badge).
  // Setup's accounts card reads the linked ids above, not the analytics store.
  const [analytics, report, automations, work, rawNotes, taskBoard] = await Promise.all([
    tab === "results" ? getPortalClientAnalytics(me.agencyId, clientId, window, { sections: false }) : null,
    tab === "results" ? getPortalReport(me.agencyId, clientId, period) : null,
    tab === "setup" ? getPortalAutomations(me.agencyId, clientId) : null,
    loadWorkPanelData(me.agencyId, client.id, tab === "this-month" ? sp.workMonth : undefined),
    tab === "this-month" ? listAllReportNotes(me.agencyId, client.id) : [],
    tab === "tasks" ? listPortalBoard(client.id) : null,
  ]);
  // The badge always counts the current month, whatever workMonth the panel shows.
  const badgeWork = work.month === work.current ? work : await loadWorkPanelData(me.agencyId, client.id, undefined);
  const notes = rawNotes.map((n) => ({ id: n.id, month: n.month, body: n.body, createdAt: n.createdAt.toISOString() }));

  const base = `/portal/clients/${client.id}`;
  const keep = { window: sp.window, period: sp.period, workMonth: sp.workMonth };
  const doneCount = badgeWork.items.filter((i) => !i.hidden).length + badgeWork.manual.length;
  const todo = steps.filter((s) => !s.done).length;
  const analyticsShown = analytics?.state === "unavailable" || (analytics?.state === "ready" && Object.values(analytics.links).some(Boolean));
  const reportShown = !!report && hasReportContent(report);
  const tabRows: { key: ClientTab; label: string; badge?: string }[] = [
    { key: "this-month", label: "This month", badge: doneCount > 0 ? `${doneCount} done` : undefined },
    ...(tasksOn ? [{ key: "tasks" as const, label: "Tasks" }] : []),
    { key: "results", label: "Results" },
    { key: "setup", label: "Setup", badge: todo > 0 ? `${todo} to do` : undefined },
  ];

  const sectionHead = (icon: React.ReactNode, title: string) => (
    <div className="flex items-center gap-2.5">
      <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-primary/12 text-primary ring-1 ring-inset ring-primary/20">{icon}</div>
      <h2 className="text-base font-semibold tracking-tight text-foreground">{title}</h2>
    </div>
  );

  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-8 sm:px-6">
      <Link href="/portal" className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="h-4 w-4" />
        All clients
      </Link>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">{client.businessName}</h1>
          {client.website && <p className="text-sm text-muted-foreground">{client.website}</p>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {client.driveUrl && (
            <a
              href={client.driveUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-border/60 bg-card px-3 text-sm font-medium text-foreground transition-colors hover:bg-muted"
            >
              <FolderOpen className="h-4 w-4 text-primary" />
              Drive folder
              <ExternalLink className="h-3.5 w-3.5 text-muted-foreground" />
            </a>
          )}
          <Link
            href={`${base}/report`}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-primary px-3.5 text-sm font-medium text-primary-foreground transition-opacity hover:opacity-90"
          >
            <Eye className="h-4 w-4" />
            See what the client sees
          </Link>
        </div>
      </div>

      <SetupChecklist steps={steps} setupHref={clientTabHref(base, "setup", keep)} />
      <ClientPageTabs tabs={tabRows} active={tab} hrefFor={(t) => clientTabHref(base, t, keep)} />

      {tab === "this-month" && (
        <div className="mt-8 space-y-6">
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
            upcoming={work.upcoming}
            tasksHref={`${base}?tab=tasks`}
            readOnly={me.preview}
          />
          <ReportNotes clientAccountId={client.id} notes={notes} readOnly={me.preview} />
        </div>
      )}

      {tab === "tasks" && taskBoard && (
        taskBoard.ok ? (
          <PortalTaskBoard clientId={client.id} board={taskBoard.board} people={taskBoard.people} />
        ) : (
          <p className="mt-8 rounded-2xl border border-border/60 bg-card px-5 py-8 text-center text-sm text-muted-foreground">{taskBoard.error}</p>
        )
      )}

      {tab === "results" && (
        <>
          {!analyticsShown && !reportShown && (
            <p className="mt-8 rounded-2xl border border-border/60 bg-card px-5 py-8 text-center text-sm text-muted-foreground">
              Results show here once this client&apos;s accounts are linked.{" "}
              <Link href={clientTabHref(base, "setup", keep)} className="font-medium text-primary hover:underline">
                Go to Setup
              </Link>
            </p>
          )}
          {analytics?.state === "unavailable" && (
            <section className="mt-8">
              <PortalAnalyticsUnavailable />
            </section>
          )}
          {analytics?.state === "ready" && analyticsShown && (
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
          {reportShown && report && (
            <section className="mt-8">
              {sectionHead(<BarChart3 className="h-4 w-4" />, "Reports")}
              <PortalReports report={report} />
            </section>
          )}
        </>
      )}

      {tab === "setup" && (
        <div className="mt-8 grid gap-6 lg:grid-cols-2">
          <div className="space-y-6">
            <ClientGoalsCard clientAccountId={client.id} goals={goals} defaultStartedOn={client.createdAt.toISOString().slice(0, 10)} readOnly={me.preview} />
            <section>
              {sectionHead(<ClipboardList className="h-4 w-4" />, "Onboarding")}
              {forms ? (
                <PortalOnboardingForm clientId={client.id} forms={forms} />
              ) : (
                <p className="mt-4 rounded-2xl border border-border/60 bg-card px-5 py-8 text-center text-sm text-muted-foreground">
                  The onboarding form will appear here once this client is set up.
                </p>
              )}
            </section>
          </div>
          <div className="space-y-6">
            <PortalAccountsCard links={accounts.links} />
            <ReportDayCard agencyId={me.agencyId} clientAccountId={client.id} reportDay={client.reportDay} readOnly={me.preview} scope="portal" />
            <ReportLinkPanel clientAccountId={client.id} links={links} readOnly={me.preview} />
            <section>
              {sectionHead(<Zap className="h-4 w-4" />, "Automations")}
              <PortalAutomations rows={automations ?? []} />
            </section>
          </div>
        </div>
      )}
    </div>
  );
}
