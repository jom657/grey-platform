import Link from "next/link";
import { notFound, unstable_rethrow } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { requireAdminOrManager } from "@/lib/agents/auth";
import { prisma } from "@/lib/prisma";
import { ReportLinkPanel } from "@/components/agency-workspace/ReportLinkPanel";
import { ReportNotes } from "@/components/agency-workspace/ReportNotes";
import { listReportLinks, toLinkRows } from "@/lib/reports/links";
import { listAllReportNotes } from "@/lib/reports/notes";
import { DataSourcesCard } from "@/components/clients/DataSourcesCard";
import { teamMayConnectReportingLogin } from "@/lib/agency-workspace/team-access";
import { ReportDayCard } from "@/components/agency-workspace/ReportDayCard";
import { ClientAccessPanel } from "@/components/agency-workspace/ClientAccessPanel";
import { getTeamAccessPanel } from "@/actions/client-access";
import { CLIENT_GOOGLE_SERVICES } from "@/lib/agencies/constants";
import type { GoogleService } from "@/lib/platform/client-login";

const TEAM_READ_ONLY = "Only admins and managers can change this";

// A client's page for the team, inside its agency. The agency id in the URL
// must own the client: another agency's client id is a 404.
// ?focus=<GOOGLE_*> opens that account's picker; ?focus=report-day the report day field
// (links from the agency page's setup checklist and client table).
export default async function AgencyClientPage({
  params,
  searchParams,
}: {
  params: Promise<{ agencyId: string; clientId: string }>;
  searchParams?: Promise<{ focus?: string }>;
}) {
  const { userId } = await requireAdminOrManager();
  // The report link and note actions admit only an active ADMIN or MANAGER (not MEMBER): same check here.
  const readOnly = !(await teamMayConnectReportingLogin(userId));
  const { agencyId, clientId } = await params;
  const focus = (await searchParams)?.focus;
  const focusService = (CLIENT_GOOGLE_SERVICES as readonly string[]).includes(focus ?? "") ? (focus as GoogleService) : undefined;
  const client = await prisma.clientAccount.findFirst({
    where: { id: clientId, agencyId },
    select: { id: true, businessName: true, website: true, reportDay: true, agency: { select: { name: true } } },
  });
  if (!client) notFound();
  const [rawLinks, rawNotes] = await Promise.all([listReportLinks(agencyId, client.id), listAllReportNotes(agencyId, client.id)]);
  // Access panel: active ADMIN/MANAGER only (the actions refuse a MEMBER). The first read makes
  // the client's link if it has none.
  // The action answers { ok: false } on failure; the catch is a last guard (panel shows "unavailable").
  const access = readOnly
    ? null
    : await getTeamAccessPanel(agencyId, client.id).catch((err: unknown) => {
        unstable_rethrow(err);
        return { ok: false as const, error: "unavailable" };
      });
  const links = toLinkRows(rawLinks);
  const notes = rawNotes.map((n) => ({ id: n.id, month: n.month, body: n.body, createdAt: n.createdAt.toISOString() }));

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
        <h1 className="text-2xl font-bold tracking-tight text-foreground">{client.businessName}</h1>
        {client.website && <p className="text-sm text-muted-foreground">{client.website}</p>}
      </div>

      <section className="rounded-2xl border border-border bg-card p-5">
        <h2 className="mb-4 text-lg font-semibold text-foreground">Data sources</h2>
        <DataSourcesCard
          clientAccountId={client.id}
          focus={focusService}
          connectLoginHref={`/admin/agencies/${agencyId}?view=accounts#connected-accounts`}
        />
      </section>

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

      <ReportDayCard
        agencyId={agencyId}
        clientAccountId={client.id}
        reportDay={client.reportDay}
        readOnly={readOnly}
        focused={focus === "report-day"}
      />

      <ReportLinkPanel clientAccountId={client.id} links={links} readOnly={readOnly} readOnlyNote={TEAM_READ_ONLY} scope="team" />
      <ReportNotes clientAccountId={client.id} notes={notes} readOnly={readOnly} readOnlyNote={TEAM_READ_ONLY} scope="team" />
    </div>
  );
}
