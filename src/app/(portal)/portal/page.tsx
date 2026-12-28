import Link from "next/link";
import { redirect } from "next/navigation";
import { portalAuth } from "@/lib/auth";
import { listPortalClientAccounts } from "@/actions/portal-clients";
import { listClientAccounts } from "@/actions/clients";
import { listAgencies } from "@/actions/agencies";
import { ClientsAdminView } from "@/components/analytics/clients/ClientsAdminView";
import { loadTeamClientsExtras } from "@/lib/agencies/team-portal";
import { ClientEmailNotice } from "@/components/agencies/ClientEmailNotice";
import { NeedsAttention } from "@/components/health/NeedsAttention";
import { AgencySetupChecklist } from "@/components/agency-workspace/AgencySetupChecklist";
import { ClientBoard, parseBoardTab } from "@/components/agency-workspace/ClientBoard";
import { cn } from "@/lib/utils";
import { ReconnectLoginsNotice } from "@/components/portal/ReconnectLoginsNotice";
import { loadBrokenOwnLogins } from "@/lib/agencies/portal-settings-data";
import { loadAgentAvailable } from "@/lib/agency-agents/enabled";

type View = "clients" | "board";
const VIEWS: { key: View; label: string; href: string }[] = [
  { key: "clients", label: "Clients", href: "/portal" },
  { key: "board", label: "Board", href: "/portal?view=board" },
];

// The agency's Clients page: the same view the team has, scoped to this agency's own clients.
// A team viewer also gets what the team's agency page showed: the agency's Health items, the
// "Get this agency ready" checklist, the client email notice (not-ready state included), the
// team's Clients table (an ADMIN/MANAGER: team columns and edit sheet) and a Board tab.
export default async function PortalHome({ searchParams }: { searchParams?: Promise<{ view?: string; tab?: string }> } = {}) {
  const me = await portalAuth();
  if (!me) redirect("/client-login");
  // One line per own login that stopped working, linking to its row on Connected accounts.
  // AgencyConnection is platform-only, so this lib reads it with prisma, given the session's agency id.
  const broken = await loadBrokenOwnLogins(me.agencyId, me.viewer);
  // "Chat with AI" on each row, when this viewer has the AI agent here (every client is this agency's).
  const aiAgents = { [me.agencyId]: await loadAgentAvailable(me.agencyId, me.viewer) };
  if (me.viewer !== "team") {
    const clients = await listPortalClientAccounts();
    if (!broken.length) return <ClientsAdminView host="portal" clients={clients} aiAgents={aiAgents} />;
    return (
      <>
        <div className="mx-auto w-full max-w-[1200px] px-4 pt-8 sm:px-6">
          <ReconnectLoginsNotice services={broken} />
        </div>
        <ClientsAdminView host="portal" clients={clients} aiAgents={aiAgents} />
      </>
    );
  }

  const sp = (await searchParams) ?? {};
  const view: View = sp.view === "board" ? "board" : "clients";
  const extras = await loadTeamClientsExtras(me.agencyId, me.teamRole);
  const { clientEmail, health, board, steps } = extras;

  // An ADMIN/MANAGER gets the team table (agency picker, delete, CallRail, pin, sign-in link,
  // release). Its list action follows the same scope cookie as portalAuth; the filter keeps it to
  // this agency even so. A MEMBER is read-only: the team table and edit sheet would open write paths
  // (delete, agency move, CallRail, pin, sign-in link, release), so they get the agency's table read-only.
  const table =
    view !== "clients" ? null : me.canWrite ? (
      <ClientsAdminView
        host="team"
        clients={(await listClientAccounts()).filter((c) => c.agencyId === me.agencyId)}
        agencies={await listAgencies()}
        defaultAgencyId={me.agencyId}
        inPortal
        aiAgents={aiAgents}
      />
    ) : (
      <ClientsAdminView host="portal" clients={await listPortalClientAccounts()} viewer="team" readOnly aiAgents={aiAgents} />
    );

  return (
    <>
      <div className="mx-auto w-full max-w-[1200px] space-y-6 px-4 pt-8 sm:px-6">
        {/* The layout already shows the 7-day notice (SCHEDULED); the team also sees ON and NOT_READY. */}
        {clientEmail.state !== "SCHEDULED" && <ClientEmailNotice state={clientEmail} showNotReady />}
        <ReconnectLoginsNotice services={broken} />
        {health.openCount > 0 && (
          <NeedsAttention
            groups={health.needsAttention}
            total={health.openCount}
            notSetUp={health.agencies.filter((a) => !a.setUp).length}
          />
        )}
        <AgencySetupChecklist steps={steps} />
        <nav aria-label="Clients views" className="flex gap-1 border-b border-border">
          {VIEWS.map((v) => (
            <Link
              key={v.key}
              href={v.href}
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
      </div>
      {table}
      {view === "board" && (
        <div className="mx-auto w-full max-w-[1200px] px-4 py-6 sm:px-6">
          <ClientBoard
            board={board}
            host="team"
            inPortal
            agencyId={me.agencyId}
            tab={parseBoardTab(sp.tab)}
            canAdd={me.canWrite}
            showSummary={false}
          />
        </div>
      )}
    </>
  );
}
