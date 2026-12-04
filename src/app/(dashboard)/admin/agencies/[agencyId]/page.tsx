import { notFound } from "next/navigation";
import { getAgencyDetail } from "@/actions/agencies";
import { AgencyDetailView } from "@/components/admin/agencies/AgencyDetail";
import { AgencyIntakeSection } from "@/components/admin/agencies/AgencyIntakeSection";
import { ClientEmailNotice } from "@/components/agencies/ClientEmailNotice";
import { safeClientEmailState } from "@/lib/agencies/client-email-notice";
import { auth } from "@/lib/auth";
import { getAgencyBoard } from "@/lib/agency-workspace/board";
import { teamMayConnectReportingLogin } from "@/lib/agency-workspace/team-access";
import { ClientBoard, parseBoardTab } from "@/components/agency-workspace/ClientBoard";
import { AgencyHealthSummary } from "@/components/health/AgencyHealthSummary";
import { ensureFreshIssues } from "@/lib/platform-health/reconcile";
import { readHealth } from "@/lib/platform-health/read";
import { reconcileAfterFix } from "@/lib/platform-health/after-fix";

export default async function AgencyPage({
  params,
  searchParams,
}: {
  params: Promise<{ agencyId: string }>;
  searchParams?: Promise<{ tab?: string }>;
}) {
  const { agencyId } = await params;
  const tab = parseBoardTab((await searchParams)?.tab);
  const agency = await getAgencyDetail(agencyId);
  if (!agency) notFound();
  // Client email in the agency's name (E2): loading this page also starts the
  // 7-day notice the first time the agency has a sender and a reply-to email.
  const clientEmail = await safeClientEmailState(agencyId);
  // Display only: startAgencyPreview re-checks ADMIN against the database.
  const session = await auth();
  const role = session?.user?.role;
  // Add clients is active ADMIN/MANAGER only (same check as its page and actions).
  const canAdd = !!session?.user?.id && (await teamMayConnectReportingLogin(session.user.id));
  const canPreview = role === "ADMIN";
  // The Health page's rows for this agency (same reader, scoped to it). Opening
  // the page may have just started the notice (the Fix for "notice not
  // started"), so its client email row is re-checked first.
  await reconcileAfterFix([`sender:${agencyId}`]);
  await ensureFreshIssues();
  const health = await readHealth({ agencyId, role: role === "ADMIN" || role === "MANAGER" ? role : "MEMBER" });
  const board = await getAgencyBoard(agencyId);
  return (
    <div className="mx-auto max-w-[1440px] p-4 sm:p-6 lg:p-8">
      <div className="mb-6">
        <AgencyHealthSummary health={health} />
      </div>
      <section className="mb-6">
        <h2 className="mb-3 text-lg font-semibold text-foreground">Clients</h2>
        <ClientBoard board={board} host="team" agencyId={agencyId} tab={tab} canAdd={canAdd} />
      </section>
      <ClientEmailNotice state={clientEmail} showNotReady className="mb-6" />
      <AgencyDetailView agency={agency} canPreview={canPreview} />
      <AgencyIntakeSection agencyId={agencyId} />
    </div>
  );
}
