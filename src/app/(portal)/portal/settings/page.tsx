import { notFound, redirect } from "next/navigation";
import { portalAuth } from "@/lib/auth";
import { loadTeamAgency } from "@/lib/agencies/team-portal";
import { AgencyAccounts, AgencyHeader, AgencySettings } from "@/components/admin/agencies/AgencyDetail";
import { AgencyFeatures } from "@/components/admin/agencies/AgencyFeatures";
import { AgencyIntakeSection } from "@/components/admin/agencies/AgencyIntakeSection";
import { AgencyPlaybookCard } from "@/components/admin/agencies/AgencyPlaybookCard";
import { SettingsTabs } from "@/components/portal/settings/SettingsTabs";
import { readAgencyPlaybook } from "@/lib/agencies/playbook";
import { pickSettingsTab } from "@/lib/portal/settings-tabs";

// Team only for now (an active ADMIN or MANAGER working in this agency's portal). Agency staff and a
// team MEMBER get a 404. One page, one tab at a time (?tab=), and each tab loads only its own data.
export default async function PortalSettingsPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const me = await portalAuth();
  if (!me) redirect("/client-login");
  if (me.viewer !== "team" || !me.canWrite) notFound();
  const tab = pickSettingsTab((await searchParams).tab);

  let body: React.ReactNode;
  if (tab === "playbook") {
    const playbook = await readAgencyPlaybook(me.agencyId);
    body = <AgencyPlaybookCard key={me.agencyId} agencyId={me.agencyId} initial={playbook} />;
  } else if (tab === "intake") {
    body = <AgencyIntakeSection agencyId={me.agencyId} />;
  } else if (tab === "team") {
    body = <p className="text-sm text-muted-foreground">Agency users are managed here.</p>;
  } else {
    const data = await loadTeamAgency(me.agencyId);
    if (!data) notFound();
    if (tab === "accounts") {
      body = (
        <>
          <AgencyHeader agency={data.agency} reportingLogins={data.reportingLogins} />
          <AgencyAccounts agency={data.agency} reportingLogins={data.reportingLogins} canConnectReporting={me.canWrite} />
        </>
      );
    } else if (tab === "features") {
      body = <AgencyFeatures agency={data.agency} />;
    } else {
      body = <AgencySettings agency={data.agency} />;
    }
  }

  return (
    <div className="mx-auto w-full max-w-[1200px] space-y-6 px-4 py-8 sm:px-6">
      <SettingsTabs active={tab} />
      {body}
    </div>
  );
}
