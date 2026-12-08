import Link from "next/link";
import { notFound, unstable_rethrow } from "next/navigation";
import { ArrowLeft, Eye } from "lucide-react";
import { requireAdminOrManager } from "@/lib/agents/auth";
import { prisma } from "@/lib/prisma";
import { ReportLinkPanel } from "@/components/agency-workspace/ReportLinkPanel";
import { ClientAccessPanel } from "@/components/agency-workspace/ClientAccessPanel";
import { getTeamAccessPanel } from "@/actions/client-access";
import { MonthlyReportEditor } from "@/components/agency-workspace/MonthlyReportEditor";
import { ClientGoalsCard } from "@/components/agency-workspace/ClientGoalsCard";
import { getGoals } from "@/lib/reports/goals";
import { ClientWorkPanel } from "@/components/agency-workspace/ClientWorkPanel";
import { loadWorkPanelData } from "@/lib/reports/work-panel-data";
import { currentReportLink, listReportLinks, toLinkRows } from "@/lib/reports/links";
import { loadReportTab, reportReadyFor } from "@/lib/reports/monthly/tab-data";
import { reportEmailRecipients } from "@/lib/reports/monthly/recipients";
import { DataSourcesCard } from "@/components/clients/DataSourcesCard";
import { teamMayConnectReportingLogin } from "@/lib/agency-workspace/team-access";
import { ReportDayCard } from "@/components/agency-workspace/ReportDayCard";
import { CLIENT_GOOGLE_SERVICES } from "@/lib/agencies/constants";
import type { GoogleService } from "@/lib/platform/client-login";
import { SetupChecklist } from "@/components/agency-workspace/SetupChecklist";
import { ClientPageTabs, clientTabHref } from "@/components/agency-workspace/ClientPageTabs";
import { clientSetupSteps, countLinkedIds, pickClientTab, type ClientTab } from "@/lib/agency-workspace/client-setup";
import { MapGridPanel } from "@/components/map-grids/MapGridPanel";
import { agencyHasMapGrids } from "@/lib/map-grids/feature";
import { listClientMapGrids } from "@/lib/map-grids/read";
import { teamGbpPicks } from "@/lib/map-grids/gbp-picks";
import {
  deleteAgencyClientMapGrid,
  getAgencyClientMapGrids,
  locateAgencyClientMapGridBusiness,
  runAgencyClientMapGridNow,
  saveAgencyClientMapGrid,
  setAgencyClientMapGridActive,
} from "@/actions/agency-client-map-grids";

const TEAM_READ_ONLY = "Only admins and managers can change this";
const TABS: ClientTab[] = ["this-month", "report", "setup"];

// A client's page for the team, inside its agency. The agency id in the URL
// must own the client: another agency's client id is a 404.
// ?focus=<GOOGLE_*> opens that account's picker; ?focus=report-day the report day field
// (links from the agency page's setup checklist and client table); a focus opens the Setup tab. ?workMonth=YYYY-MM shows last
// month in the work panel; ?tab=report&reportMonth=YYYY-MM opens that month's report.
export default async function AgencyClientPage({
  params,
  searchParams,
}: {
  params: Promise<{ agencyId: string; clientId: string }>;
  searchParams?: Promise<{ focus?: string; workMonth?: string; reportMonth?: string; tab?: string }>;
}) {
  const { userId } = await requireAdminOrManager();
  // The report link and note actions admit only an active ADMIN or MANAGER (not MEMBER): same check here.
  const readOnly = !(await teamMayConnectReportingLogin(userId));
  const { agencyId, clientId } = await params;
  const sp = await searchParams;
  const focus = sp?.focus;
  const focusService = (CLIENT_GOOGLE_SERVICES as readonly string[]).includes(focus ?? "") ? (focus as GoogleService) : undefined;
  const client = await prisma.clientAccount.findFirst({
    where: { id: clientId, agencyId },
    select: { id: true, businessName: true, website: true, contactEmail: true, ccEmails: true, reportDay: true, createdAt: true, agency: { select: { name: true } } },
  });
  if (!client) notFound();
  const [rawLinks, currentLink, goals, linkedIds] = await Promise.all([
    listReportLinks(agencyId, client.id),
    currentReportLink(agencyId, client.id),
    getGoals(agencyId, client.id),
    countLinkedIds(agencyId, client.id),
  ]);
  const links = toLinkRows(rawLinks);
  // The team page has no onboarding step and no Results tab.
  const steps = clientSetupSteps({ linkedIds, reportDay: client.reportDay, links, goal: goals?.goal ?? null, onboardingPct: null });
  const tab = pickClientTab(sp?.tab ?? (focus ? "setup" : undefined), steps, TABS);
  // Access panel (Setup tab): active ADMIN/MANAGER only (the actions refuse a MEMBER). The first
  // read makes the client's link if it has none. The action answers { ok: false } on failure;
  // the catch is a last guard so the panel shows its note instead of the page failing.
  const access =
    readOnly || tab !== "setup"
      ? null
      : await getTeamAccessPanel(agencyId, client.id).catch((err: unknown) => {
          unstable_rethrow(err);
          return { ok: false as const, error: "Client access isn't available right now." };
        });

  // Map Tracker set-up (Setup tab): only when the agency has map grids on. Grids show on Analytics → Map Tracker once scanned.
  const mapGridsOn = tab === "setup" && (await agencyHasMapGrids(agencyId));
  const [mapGrids, mapGridLocations] = mapGridsOn
    ? await Promise.all([listClientMapGrids(client.id, { includeCompetitors: true, rawErrors: true }), teamGbpPicks(client.id)])
    : [null, []];

  const [work, reportTab, reportReady, recipients] = await Promise.all([
    loadWorkPanelData(agencyId, client.id, tab === "this-month" ? sp?.workMonth : undefined),
    tab === "report" ? loadReportTab(agencyId, client.id, sp?.reportMonth) : null,
    reportReadyFor(agencyId, client.id),
    tab === "report" ? reportEmailRecipients(agencyId, client) : [],
  ]);
  // The badge always counts the current month, whatever workMonth the panel shows.
  const badgeWork = work.month === work.current ? work : await loadWorkPanelData(agencyId, client.id, undefined);

  const base = `/admin/agencies/${agencyId}/clients/${client.id}`;
  const keep = { workMonth: sp?.workMonth, reportMonth: sp?.reportMonth };
  const doneCount = badgeWork.items.filter((i) => !i.hidden).length + badgeWork.manual.length;
  const todo = steps.filter((s) => !s.done).length;
  const tabRows: { key: ClientTab; label: string; badge?: string }[] = [
    { key: "this-month", label: "This month", badge: doneCount > 0 ? `${doneCount} done` : undefined },
    { key: "report", label: "Report", badge: reportReady ? "Draft ready" : undefined },
    { key: "setup", label: "Setup", badge: todo > 0 ? `${todo} to do` : undefined },
  ];

  return (
    <div className="mx-auto max-w-[1100px] space-y-6 p-4 sm:p-6 lg:p-8">
      <div>
        <Link
          href={`/admin/agencies/${agencyId}`}
          className="mb-3 inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="h-4 w-4" />
          {client.agency.name}
        </Link>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-foreground">{client.businessName}</h1>
            {client.website && <p className="text-sm text-muted-foreground">{client.website}</p>}
          </div>
          <Link
            href={`${base}/report`}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-primary px-3.5 text-sm font-medium text-primary-foreground transition-opacity hover:opacity-90"
          >
            <Eye className="h-4 w-4" />
            See what the client sees
          </Link>
        </div>
        <SetupChecklist steps={steps} setupHref={clientTabHref(base, "setup", keep)} />
        <ClientPageTabs tabs={tabRows} active={tab} hrefFor={(t) => clientTabHref(base, t, keep)} />
      </div>

      {tab === "this-month" && (
        <div className="space-y-6">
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
            readOnly={readOnly}
            readOnlyNote={TEAM_READ_ONLY}
            scope="team"
          />
        </div>
      )}

      {tab === "report" && reportTab && (
        <MonthlyReportEditor
          scope="team"
          clientAccountId={client.id}
          data={reportTab}
          readOnly={readOnly}
          readOnlyNote={TEAM_READ_ONLY}
          hasContactEmail={recipients.length > 0}
          recipients={recipients}
        />
      )}

      {tab === "setup" && (
        <div className="grid gap-6 lg:grid-cols-2">
          <div className="space-y-6">
            <ClientGoalsCard
              clientAccountId={client.id}
              goals={goals}
              defaultStartedOn={client.createdAt.toISOString().slice(0, 10)}
              readOnly={readOnly}
              readOnlyNote={TEAM_READ_ONLY}
              scope="team"
            />
            <ReportDayCard
              agencyId={agencyId}
              clientAccountId={client.id}
              reportDay={client.reportDay}
              readOnly={readOnly}
              focused={focus === "report-day"}
            />
          </div>
          <div className="space-y-6">
            <section className="rounded-2xl border border-border bg-card p-5">
              <h2 className="mb-4 text-lg font-semibold text-foreground">Data sources</h2>
              <DataSourcesCard
                clientAccountId={client.id}
                focus={focusService}
                connectLoginHref={`/admin/agencies/${agencyId}?view=accounts#connected-accounts`}
              />
            </section>
            <ReportLinkPanel clientAccountId={client.id} current={currentLink ? { id: currentLink.id, url: currentLink.url } : null} links={links} readOnly={readOnly} readOnlyNote={TEAM_READ_ONLY} scope="team" />
            <ClientAccessPanel
              clientAccountId={client.id}
              agencyId={agencyId}
              panel={access?.ok ? access.panel : null}
              scope="team"
              readOnly={readOnly}
              readOnlyNote={TEAM_READ_ONLY}
              unavailableNote={readOnly ? "Only admins and managers can see client access." : access && !access.ok ? access.error : undefined}
              loginHref={`/admin/agencies/${agencyId}?view=accounts#connected-accounts`}
            />
          </div>
          {mapGrids && (mapGrids.length > 0 || !readOnly) && (
            <section className="lg:col-span-2">
              <MapGridPanel
                initialGrids={mapGrids}
                canEdit={!readOnly}
                gbpLocations={mapGridLocations}
                competitorsNote="Not shown to the client."
                actions={{
                  load: getAgencyClientMapGrids.bind(null, agencyId, client.id),
                  locate: locateAgencyClientMapGridBusiness.bind(null, agencyId, client.id),
                  save: saveAgencyClientMapGrid.bind(null, agencyId, client.id),
                  setActive: setAgencyClientMapGridActive.bind(null, agencyId, client.id),
                  remove: deleteAgencyClientMapGrid.bind(null, agencyId, client.id),
                  runNow: runAgencyClientMapGridNow.bind(null, agencyId, client.id),
                }}
              />
            </section>
          )}
        </div>
      )}
    </div>
  );
}
