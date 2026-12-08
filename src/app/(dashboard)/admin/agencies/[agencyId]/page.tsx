import Link from "next/link";
import { notFound } from "next/navigation";
import { getAgencyDetail } from "@/actions/agencies";
import { AgencyAccounts, AgencyHeader, AgencySettings } from "@/components/admin/agencies/AgencyDetail";
import { AgencyPlaybookCard } from "@/components/admin/agencies/AgencyPlaybookCard";
import { readAgencyPlaybook } from "@/lib/agencies/playbook";
import { AgencyIntakeSection } from "@/components/admin/agencies/AgencyIntakeSection";
import { ClientEmailNotice } from "@/components/agencies/ClientEmailNotice";
import { safeClientEmailState } from "@/lib/agencies/client-email-notice";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { getAgencyBoard } from "@/lib/agency-workspace/board";
import { agencySetupSteps, type SetupInput } from "@/lib/agency-workspace/setup-steps";
import { teamMayConnectReportingLogin } from "@/lib/agency-workspace/team-access";
import { ClientBoard, parseBoardTab } from "@/components/agency-workspace/ClientBoard";
import { AgencySetupChecklist } from "@/components/agency-workspace/AgencySetupChecklist";
import { NeedsAttention } from "@/components/health/NeedsAttention";
import { ensureFreshIssues } from "@/lib/platform-health/reconcile";
import { readHealth } from "@/lib/platform-health/read";
import { reconcileAfterFix } from "@/lib/platform-health/after-fix";
import { cn } from "@/lib/utils";

type View = "clients" | "accounts" | "settings";
const VIEWS: { key: View; label: string }[] = [
  { key: "clients", label: "Clients" },
  { key: "accounts", label: "Accounts" },
  { key: "settings", label: "Settings" },
];
function parseView(v: string | undefined): View {
  return v === "accounts" || v === "settings" ? v : "clients";
}

// The team's agency page (design 2026-12-05-agency-page-setup): header, open
// problems (only when there are any), the setup checklist, then one of three
// tabs by ?view= (Clients, Accounts, Settings).
export default async function AgencyPage({
  params,
  searchParams,
}: {
  params: Promise<{ agencyId: string }>;
  searchParams?: Promise<{ tab?: string; view?: string }>;
}) {
  const { agencyId } = await params;
  const sp = (await searchParams) ?? {};
  const tab = parseBoardTab(sp.tab);
  const view = parseView(sp.view);
  const agency = await getAgencyDetail(agencyId);
  if (!agency) notFound();
  // Client email in the agency's name (E2): loading this page also starts the
  // 7-day notice the first time the agency has a sender and a reply-to email.
  const clientEmail = await safeClientEmailState(agencyId);
  const playbook = view === "settings" ? await readAgencyPlaybook(agencyId) : null;
  // Display only: startAgencyPreview re-checks ADMIN against the database.
  const session = await auth();
  const role = session?.user?.role;
  // Add clients and the reporting login are active ADMIN/MANAGER only (same check as their actions).
  const canAdd = !!session?.user?.id && (await teamMayConnectReportingLogin(session.user.id));
  const canPreview = role === "ADMIN";
  // The Health page's rows for this agency (same reader, scoped to it). Opening
  // the page may have just started the notice (the Fix for "notice not
  // started"), so its client email row is re-checked first.
  await reconcileAfterFix([`sender:${agencyId}`]);
  await ensureFreshIssues();
  const [health, board, reportingLogins] = await Promise.all([
    readHealth({ agencyId, role: role === "ADMIN" || role === "MANAGER" ? role : "MEMBER" }),
    getAgencyBoard(agencyId),
    // Never the secrets: id, address and status only.
    prisma.agencyGoogleLogin.findMany({
      where: { agencyId },
      select: { id: true, accountEmail: true, status: true },
      orderBy: { createdAt: "asc" },
    }),
  ]);

  const gbpConnection = agency.connections.find((c) => c.service === "GOOGLE_GBP");
  const gbp: SetupInput["gbp"] = gbpConnection
    ? gbpConnection.status === "BROKEN" || gbpConnection.reconnectNeeded
      ? "broken"
      : "connected"
    : agency.onPlatform.includes("GOOGLE_GBP")
      ? "platform"
      : "off";
  const steps = agencySetupSteps({ agencyId, reportingLogins, gbp, rows: board.rows });
  const base = `/admin/agencies/${agencyId}`;

  return (
    <div className="mx-auto max-w-[1440px] space-y-6 p-4 sm:p-6 lg:p-8">
      <AgencyHeader agency={agency} canPreview={canPreview} reportingLogins={reportingLogins} />
      <ClientEmailNotice state={clientEmail} showNotReady />

      {health.openCount > 0 && (
        <NeedsAttention
          groups={health.needsAttention}
          total={health.openCount}
          notSetUp={health.agencies.filter((a) => !a.setUp).length}
        />
      )}

      <AgencySetupChecklist steps={steps} />

      <div>
        <nav aria-label="Agency sections" className="mb-4 flex gap-1 border-b border-border">
          {VIEWS.map((v) => (
            <Link
              key={v.key}
              href={v.key === "clients" ? base : `${base}?view=${v.key}`}
              aria-current={v.key === view ? "page" : undefined}
              className={cn(
                "-mb-px border-b-2 px-4 py-2.5 text-sm font-medium transition-colors",
                v.key === view
                  ? "border-primary text-foreground"
                  : "border-transparent text-muted-foreground hover:text-foreground",
              )}
            >
              {v.label}
              {v.key === "clients" && <span className="ml-1.5 tabular-nums text-muted-foreground">{board.rows.length}</span>}
            </Link>
          ))}
        </nav>

        {view === "clients" && (
          <ClientBoard board={board} host="team" agencyId={agencyId} tab={tab} canAdd={canAdd} showSummary={false} />
        )}
        {view === "accounts" && (
          <AgencyAccounts agency={agency} reportingLogins={reportingLogins} canConnectReporting={canAdd} />
        )}
        {view === "settings" && (
          <div className="space-y-6">
            <AgencySettings agency={agency} />
            <AgencyIntakeSection agencyId={agencyId} />
            <AgencyPlaybookCard key={agencyId} agencyId={agencyId} initial={playbook} />
          </div>
        )}
      </div>
    </div>
  );
}
