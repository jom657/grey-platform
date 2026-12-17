import { Fragment } from "react";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { auth, portalAuth } from "@/lib/auth";
import { loadSwitcherAgencies } from "@/lib/agencies/switcher-list";
import { portalDeniedTarget } from "@/lib/agencies/portal-redirect";
import { getAgencyBrand } from "@/lib/platform/agency-brand";
import { NEUTRAL_ICON } from "@/lib/platform/neutral-icon";
import { PortalSidebar } from "@/components/portal/PortalSidebar";
import { ClientEmailNotice } from "@/components/agencies/ClientEmailNotice";
import { agencyFeatures } from "@/lib/agencies/features";
import { agencyHasTasks } from "@/lib/agency-tasks/feature";
import { readClientEmailState } from "@/lib/agencies/client-email-notice";
import { loadAgentAvailable } from "@/lib/agency-agents/enabled";

export async function generateMetadata(): Promise<Metadata> {
  const me = await portalAuth();
  if (!me) return { icons: { icon: NEUTRAL_ICON } };
  const brand = await getAgencyBrand(me.agencyId);
  return { title: brand.name, icons: { icon: brand.logoUrl ?? NEUTRAL_ICON } };
}

// Agency staff, or a team user working in the agency picked in the switcher
// (a MEMBER read-only). Shows the agency's own brand, never the platform's or Magnet's.
export default async function PortalLayout({ children }: { children: React.ReactNode }) {
  const me = await portalAuth();
  if (!me) redirect(portalDeniedTarget(!!(await auth())));
  // Read-only on page load: the notice date is set by the send path and the team's agency page.
  const [brand, clientEmail, tasksOn, features, agentOn] = await Promise.all([
    getAgencyBrand(me.agencyId),
    readClientEmailState(me.agencyId),
    agencyHasTasks(me.agencyId),
    agencyFeatures(me.agencyId),
    loadAgentAvailable(me.agencyId, me.viewer),
  ]);

  // Our team only: the agencies for the switcher (the same list the team's sidebar loads).
  const team = me.viewer === "team" ? me : null;
  const agencies = team
    ? await loadSwitcherAgencies()
    : [];

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-background">
      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        <PortalSidebar
          brandName={brand.name}
          logoUrl={brand.logoUrl ?? null}
          showSignOut={me.viewer === "agency"}
          navOptions={{ features, viewer: me.viewer, tasks: tasksOn, agents: agentOn }}
          team={team ? { agencies, currentAgencyId: me.agencyId } : undefined}
        />
        <main className="app-canvas min-w-0 flex-1 overflow-auto">
        {/* The 7-day notice before this agency's clients get email in its name (E2). */}
        {clientEmail.state === "SCHEDULED" && (
          <div className="mx-auto w-full max-w-5xl px-4 pt-6 sm:px-6">
            <ClientEmailNotice state={clientEmail} />
          </div>
        )}
        {/* Keyed by agency: a team viewer who switches agency gets a fresh page subtree, so no
            client state (a table's rows, a picked client, an open sheet) carries agency A's data
            into agency B's portal. */}
        <Fragment key={me.agencyId}>{children}</Fragment>
        </main>
      </div>
    </div>
  );
}
