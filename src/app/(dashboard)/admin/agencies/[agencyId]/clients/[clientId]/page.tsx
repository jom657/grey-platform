import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { requireAdminOrManager } from "@/lib/agents/auth";
import { prisma } from "@/lib/prisma";
import { ReportLinkPanel } from "@/components/agency-workspace/ReportLinkPanel";
import { ReportNotes } from "@/components/agency-workspace/ReportNotes";
import { listReportLinks, toLinkRows } from "@/lib/reports/links";
import { listAllReportNotes } from "@/lib/reports/notes";
import { DataSourcesCard } from "@/components/clients/DataSourcesCard";
import { teamMayConnectReportingLogin } from "@/lib/agency-workspace/team-access";

const TEAM_READ_ONLY = "Only admins and managers can change this";

// A client's page for the team, inside its agency. The agency id in the URL
// must own the client: another agency's client id is a 404.
export default async function AgencyClientPage({
  params,
}: {
  params: Promise<{ agencyId: string; clientId: string }>;
}) {
  const { userId } = await requireAdminOrManager();
  // The report link and note actions admit only an active ADMIN or MANAGER (not MEMBER): same check here.
  const readOnly = !(await teamMayConnectReportingLogin(userId));
  const { agencyId, clientId } = await params;
  const client = await prisma.clientAccount.findFirst({
    where: { id: clientId, agencyId },
    select: { id: true, businessName: true, website: true, agency: { select: { name: true } } },
  });
  if (!client) notFound();
  const [rawLinks, rawNotes] = await Promise.all([listReportLinks(agencyId, client.id), listAllReportNotes(agencyId, client.id)]);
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
        <DataSourcesCard clientAccountId={client.id} />
      </section>

      <ReportLinkPanel clientAccountId={client.id} links={links} readOnly={readOnly} readOnlyNote={TEAM_READ_ONLY} scope="team" />
      <ReportNotes clientAccountId={client.id} notes={notes} readOnly={readOnly} readOnlyNote={TEAM_READ_ONLY} scope="team" />
    </div>
  );
}
