import Link from "next/link";
import { notFound, redirect, unstable_rethrow } from "next/navigation";
import { ArrowLeft, ClipboardList, ExternalLink, Eye, FolderKanban, FolderOpen, Globe, LineChart, Zap } from "lucide-react";
import { portalAuth } from "@/lib/auth";
import { getPortalClient } from "@/lib/portal/clients";
import { getPortalOnboarding } from "@/lib/portal/onboarding";
import { agencyHasTasks } from "@/lib/agency-tasks/feature";
import { PortalOnboardingForm } from "@/components/portal/PortalOnboardingForm";
import { getPortalAutomations } from "@/lib/portal/automations";
import { PortalAutomations } from "@/components/portal/PortalAutomations";
import { getPortalClientAnalytics, parsePortalWindow } from "@/lib/portal/analytics";
import { PortalClientSummary } from "@/components/portal/PortalClientSummary";
import { PortalWindowToggle } from "@/components/portal/PortalWindowToggle";
import { ReportLinkPanel } from "@/components/agency-workspace/ReportLinkPanel";
import { ClientAccessPanel } from "@/components/agency-workspace/ClientAccessPanel";
import { getPortalAccessPanel } from "@/actions/client-access";
import { MonthlyReportEditor } from "@/components/agency-workspace/MonthlyReportEditor";
import { ClientGoalsCard } from "@/components/agency-workspace/ClientGoalsCard";
import { ClientBrainCard } from "@/components/agency-workspace/ClientBrainCard";
import { getPortalClientBrain } from "@/actions/portal-brain";
import { ClientFilesCard } from "@/components/agency-workspace/ClientFilesCard";
import { listPortalClientFiles } from "@/actions/portal-client-files";
import { getGoals } from "@/lib/reports/goals";
import { ClientWorkPanel } from "@/components/agency-workspace/ClientWorkPanel";
import { loadWorkPanelData } from "@/lib/reports/work-panel-data";
import { currentReportLink, listReportLinks, toLinkRows } from "@/lib/reports/links";
import { loadReportTab, reportReadyFor } from "@/lib/reports/monthly/tab-data";
import { reportEmailRecipients } from "@/lib/reports/monthly/recipients";
import { PortalAnalyticsUnavailable } from "@/components/portal/PortalKpiStrip";
import { PortalAccountsCard } from "@/components/portal/PortalAccountsCard";
import { DataSourcesCard } from "@/components/clients/DataSourcesCard";
import { CLIENT_GOOGLE_SERVICES } from "@/lib/agencies/constants";
import type { GoogleService } from "@/lib/platform/client-login";
import { TEAM_READ_ONLY } from "@/lib/portal/write-guard";
import { ReportDayCard } from "@/components/agency-workspace/ReportDayCard";
import { SetupChecklist } from "@/components/agency-workspace/SetupChecklist";
import { ClientPageTabs, clientTabHref } from "@/components/agency-workspace/ClientPageTabs";
import { clientSetupSteps, loadClientLinkedAccounts, pickClientTab, type ClientTab } from "@/lib/agency-workspace/client-setup";

import { getPortalMapGridLocations, getPortalMapGrids } from "@/lib/portal/map-grids";
import { loadTeamGbpPicks } from "@/lib/agencies/team-portal";
import { portalMayRunNow } from "@/lib/agencies/features";
import { agencyHasMapGrids } from "@/lib/map-grids/feature";
import { isModuleEnabled } from "@/lib/platform/modules";
import { MapGridPanel } from "@/components/map-grids/MapGridPanel";
import { loadAgentAvailable } from "@/lib/agency-agents/enabled";
import { listClientActions, listClientDeliverables } from "@/actions/agency-agent-chat";
import { ClientAgentsButton } from "@/components/agency-agents/ClientAgentsButton";
import { ClientDeliverablesCard } from "@/components/agency-agents/ClientDeliverablesCard";
import { ClientActionsCard } from "@/components/agency-agents/ClientActionsCard";
import {
  deletePortalMapGrid,
  getPortalClientMapGrids,
  locatePortalMapGridBusiness,
  runPortalMapGridNow,
  savePortalMapGrid,
  setPortalMapGridActive,
} from "@/actions/portal-map-grids";

const TABS: ClientTab[] = ["this-month", "report", "results", "setup"];

export default async function PortalClientPage({
  params,
  searchParams,
}: {
  params: Promise<{ clientId: string }>;
  searchParams: Promise<{ window?: string; workMonth?: string; reportMonth?: string; tab?: string; focus?: string; agents?: string }>;
}) {
  const me = await portalAuth();
  if (!me) redirect("/client-login");
  const { clientId } = await params;
  const client = await getPortalClient(me.agencyId, clientId);
  if (!client) notFound();
  const sp = await searchParams;
  const window = parsePortalWindow(sp.window);
  // Team viewers get the team's version of the parts both pages had (design 2026-12-08: the team
  // version wins): raw task titles, the full Data sources card, raw map grid errors.
  const team = me.viewer === "team";
  // ?focus=<GOOGLE_*> opens that account's picker on the Data sources card (team), ?focus=report-day
  // the report day field; a focus opens the Setup tab (links from the board, the setup checklist and Health).
  const focus = sp.focus;
  const focusService = team && (CLIENT_GOOGLE_SERVICES as readonly string[]).includes(focus ?? "") ? (focus as GoogleService) : undefined;

  // The checklist needs the links, goal, report day, linked ids and onboarding on every tab.
  const [rawLinks, currentLink, forms, goals, accounts] = await Promise.all([
    listReportLinks(me.agencyId, client.id),
    currentReportLink(me.agencyId, client.id),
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
  const [tasksOn, agentOn] = await Promise.all([agencyHasTasks(me.agencyId), loadAgentAvailable(me.agencyId, me.viewer)]);
  const tab = pickClientTab(sp.tab ?? (focus ? "setup" : undefined), steps, TABS);

  // Only what the open tab shows (the work list also feeds the This month badge).
  // Setup's accounts card reads the linked ids above, not the analytics store.
  // The Report badge always reads last month's report, whatever tab is open.
  const [analytics, reportTab, automations, work, reportReady, recipients, access, brain, files, deliverables, agentActions] = await Promise.all([
    tab === "results" ? getPortalClientAnalytics(me.agencyId, clientId, window, { sections: false }) : null,
    tab === "report" ? loadReportTab(me.agencyId, client.id, sp.reportMonth) : null,
    tab === "setup" ? getPortalAutomations(me.agencyId, clientId) : null,
    loadWorkPanelData(me.agencyId, client.id, tab === "this-month" ? sp.workMonth : undefined, undefined, { scrub: !team }),
    reportReadyFor(me.agencyId, client.id),
    tab === "report" ? reportEmailRecipients(me.agencyId, client) : [],
    // Access panel (Setup tab). A read-only team MEMBER reads only; the action answers { ok: false } on failure
    // and the catch is a last guard so the panel's note shows instead of the page failing.
    tab === "setup"
      ? getPortalAccessPanel(client.id).catch((err: unknown) => {
          unstable_rethrow(err);
          return { ok: false as const, error: "Client access isn't available right now." };
        })
      : null,
    // The Brain card (Setup tab), read through the portal action (tenantDb, no credentials). A
    // failed read shows the card as empty; the editor loads its own copy.
    tab === "setup"
      ? getPortalClientBrain(client.id)
          .then((r) => r.brain)
          .catch((err: unknown) => {
            unstable_rethrow(err);
            return null;
          })
      : null,
    // The Files card (Setup tab): what our team uploaded for this client, through the portal action. A failed read shows it empty.
    tab === "setup"
      ? listPortalClientFiles(client.id).catch((err: unknown) => {
          unstable_rethrow(err);
          return [];
        })
      : null,
    // The AI agent's saved work (This month tab), through the portal action (tenantDb). Null = not loaded.
    tab === "this-month" && agentOn
      ? listClientDeliverables(client.id)
          .then((r) => ("error" in r ? null : r))
          .catch((err: unknown) => {
            unstable_rethrow(err);
            return null;
          })
      : null,
    // The AI agent's proposed actions (This month tab, above the saved work), through the portal action. Null = not loaded.
    // An agency with its AI agents off still sees what our team did (filtered below).
    tab === "this-month" && (agentOn || !team)
      ? listClientActions(client.id)
          .then((r) => ("error" in r ? null : r))
          .catch((err: unknown) => {
            unstable_rethrow(err);
            return null;
          })
      : null,
  ]);
  // With the agents off only our team's finished work is left, taken out here so nothing else reaches the browser.
  const shownActions = agentOn ? agentActions : (agentActions ?? []).filter((a) => a.byAccountTeam);
  const mapGridsOn = tab === "results" && (await agencyHasMapGrids(me.agencyId));
  const mapGridsCanRunNow = mapGridsOn ? await portalMayRunNow(me, "map-grids") : false;
  const [mapGrids, mapGridLocations] = mapGridsOn
    ? await Promise.all([
        getPortalMapGrids(me.agencyId, client.id, { rawErrors: team }),
        // Team viewers keep the team picker with place ids (team-gated; the client was checked
        // against this agency by getPortalClient above). Agency staff get their linked locations.
        team ? loadTeamGbpPicks(client.id) : getPortalMapGridLocations(me.agencyId, client.id),
      ])
    : [null, []];
  // The badge always counts the current month, whatever workMonth the panel shows.
  const badgeWork = work.month === work.current ? work : await loadWorkPanelData(me.agencyId, client.id, undefined, undefined, { scrub: !team });

  const base = `/portal/clients/${client.id}`;
  const keep = { window: sp.window, workMonth: sp.workMonth, reportMonth: sp.reportMonth };
  const doneCount = badgeWork.items.filter((i) => !i.hidden).length + badgeWork.manual.length;
  const todo = steps.filter((s) => !s.done).length;
  const analyticsShown = analytics?.state === "unavailable" || (analytics?.state === "ready" && Object.values(analytics.links).some(Boolean));
  const tabRows: { key: ClientTab; label: string; badge?: string }[] = [
    { key: "this-month", label: "This month", badge: doneCount > 0 ? `${doneCount} done` : undefined },
    { key: "report", label: "Report", badge: reportReady ? "Draft ready" : undefined },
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
          {agentOn && (
            <ClientAgentsButton
              key={client.id}
              clientAccountId={client.id}
              businessName={client.businessName}
              viewer={me.viewer}
              canWrite={me.canWrite}
              initialOpen={sp.agents === "1"}
            />
          )}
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
          {tasksOn && (
            <Link
              href={`/portal/projects/${client.id}`}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-border/60 bg-card px-3 text-sm font-medium text-foreground transition-colors hover:bg-muted"
            >
              <FolderKanban className="h-4 w-4 text-primary" />
              Open project
            </Link>
          )}
          {/* Our team's website builds. Only a link: the portal reads nothing about them. */}
          {team && isModuleEnabled("websites") && (
            <Link
              href={`/websites?client=${encodeURIComponent(client.id)}`}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-border/60 bg-card px-3 text-sm font-medium text-foreground transition-colors hover:bg-muted"
            >
              <Globe className="h-4 w-4 text-primary" />
              Websites
            </Link>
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
            tasksHref={tasksOn ? `/portal/projects/${client.id}` : undefined}
            readOnly={!me.canWrite} readOnlyNote={TEAM_READ_ONLY}
          />
          {(agentOn || !!shownActions?.length) && (
            <ClientActionsCard actions={shownActions} canWrite={me.canWrite} viewer={me.viewer} accountTeamOnly={!agentOn} />
          )}
          {agentOn && <ClientDeliverablesCard deliverables={deliverables} canWrite={me.canWrite} viewer={me.viewer} />}
        </div>
      )}

      {tab === "report" && reportTab && (
        <div className="mt-8">
          <MonthlyReportEditor scope="portal" clientAccountId={client.id} data={reportTab} readOnly={!me.canWrite} readOnlyNote={TEAM_READ_ONLY} hasContactEmail={recipients.length > 0} recipients={recipients} />
        </div>
      )}

      {tab === "results" && (
        <>
          {!analyticsShown && (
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
          {mapGrids && (mapGrids.length > 0 || me.canWrite) && (
            <section className="mt-8">
              <MapGridPanel
                initialGrids={mapGrids}
                canEdit={me.canWrite}
                canRunNow={mapGridsCanRunNow}
                gbpLocations={mapGridLocations}
                competitorsNote="Not shown to the client."
                actions={{
                  load: getPortalClientMapGrids.bind(null, client.id),
                  locate: locatePortalMapGridBusiness.bind(null, client.id),
                  save: savePortalMapGrid.bind(null, client.id),
                  setActive: setPortalMapGridActive.bind(null, client.id),
                  remove: deletePortalMapGrid.bind(null, client.id),
                  runNow: runPortalMapGridNow.bind(null, client.id),
                }}
              />
            </section>
          )}
        </>
      )}

      {tab === "setup" && (
        <div className="mt-8 grid gap-6 lg:grid-cols-2">
          <div className="space-y-6">
            <ClientGoalsCard clientAccountId={client.id} goals={goals} defaultStartedOn={client.createdAt.toISOString().slice(0, 10)} readOnly={!me.canWrite} readOnlyNote={TEAM_READ_ONLY} />
            {/* The team's own editor (credentials, stamped with their email) for a team ADMIN/MANAGER; a MEMBER reads the agency's. */}
            <ClientBrainCard
              key={client.id}
              host={me.viewer === "team" && me.canWrite ? "team" : "portal"}
              clientAccountId={client.id}
              businessName={client.businessName}
              brain={brain}
              readOnly={!me.canWrite}
              readOnlyNote={TEAM_READ_ONLY}
            />
            <ClientFilesCard files={files ?? []} />
            <section>
              {sectionHead(<ClipboardList className="h-4 w-4" />, "Onboarding")}
              {forms ? (
                <PortalOnboardingForm clientId={client.id} forms={forms} readOnly={!me.canWrite} readOnlyNote={TEAM_READ_ONLY} />
              ) : (
                <p className="mt-4 rounded-2xl border border-border/60 bg-card px-5 py-8 text-center text-sm text-muted-foreground">
                  The onboarding form will appear here once this client is set up.
                </p>
              )}
            </section>
          </div>
          <div className="space-y-6">
            {/* A read-only MEMBER gets the simple card: the team card opens write paths (pickers, pins,
                sign-in links, link requests) that a read-only role must not reach. */}
            {team && me.canWrite ? (
              <section className="rounded-2xl border border-border bg-card p-5">
                <h2 className="mb-4 text-lg font-semibold text-foreground">Data sources</h2>
                <DataSourcesCard clientAccountId={client.id} focus={focusService} connectLoginHref="/portal/accounts" />
              </section>
            ) : (
              <PortalAccountsCard links={accounts.links} />
            )}
            {access && (
              <ClientAccessPanel
                clientAccountId={client.id}
                panel={access.ok ? access.panel : null}
                scope="portal"
                readOnly={!me.canWrite} readOnlyNote={TEAM_READ_ONLY}
                loginHref={team && me.canWrite ? "/portal/accounts" : undefined}
                unavailableNote={access.ok ? undefined : access.error}
              />
            )}
            <ReportDayCard agencyId={me.agencyId} clientAccountId={client.id} reportDay={client.reportDay} readOnly={!me.canWrite} focused={focus === "report-day"} scope="portal" />
            <ReportLinkPanel
              clientAccountId={client.id}
              current={currentLink ? { id: currentLink.id, url: currentLink.url } : null}
              links={links}
              readOnly={!me.canWrite} readOnlyNote={TEAM_READ_ONLY}
            />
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
