import { notFound, redirect } from "next/navigation";
import { portalAuth } from "@/lib/auth";
import { loadTeamAgency } from "@/lib/agencies/team-portal";
import { AgencyAccounts, AgencyHeader, AgencySettings } from "@/components/admin/agencies/AgencyDetail";
import { AgencyFeatures } from "@/components/admin/agencies/AgencyFeatures";
import { AgencyIntakeSection } from "@/components/admin/agencies/AgencyIntakeSection";
import { AgencyPlaybookCard } from "@/components/admin/agencies/AgencyPlaybookCard";
import { AgencyTeamTab } from "@/components/portal/settings/AgencyTeamTab";
import { listPortalAgencyUsers } from "@/actions/portal-agency-users";
import { SettingsTabs } from "@/components/portal/settings/SettingsTabs";
import { readAgencyPlaybook } from "@/lib/agencies/playbook";
import { loadPortalAccounts, loadPortalAgencySettings } from "@/lib/agencies/portal-settings-data";
import { pickSettingsTab } from "@/lib/portal/settings-tabs";
import { enabledModuleKeys } from "@/lib/platform/modules";

// Agency staff, and a team viewer (ADMIN or MANAGER edits; a MEMBER reads). One page, one tab at a
// time (?tab=), and each tab loads only its own data. An agency viewer reads its own settings
// through the portal helpers (brand fields only, Plan read-only, Connected accounts in portal mode:
// it connects its own logins, the team-only controls hidden); the team keeps the full cards.
export default async function PortalSettingsPage({ searchParams }: { searchParams: Promise<{ tab?: string; focus?: string }> }) {
  const me = await portalAuth();
  if (!me) redirect("/client-login");
  const sp = await searchParams;
  const tab = pickSettingsTab(sp.tab);
  const readOnly = !me.canWrite;

  let body: React.ReactNode;
  // An agency user and a read-only team MEMBER get the portal view: its writes go through the portal
  // guard (a MEMBER is refused there), unlike the team actions.
  if (me.viewer === "agency" || readOnly) {
    if (tab === "playbook") {
      const playbook = await readAgencyPlaybook(me.agencyId);
      body = <AgencyPlaybookCard key={me.agencyId} host="portal" agencyId={me.agencyId} initial={playbook} readOnly={readOnly} />;
    } else if (tab === "intake") {
      body = <AgencyIntakeSection host="portal" agencyId={me.agencyId} readOnly={readOnly} />;
    } else if (tab === "team") {
      body = <AgencyTeamTab rows={await listPortalAgencyUsers()} readOnly={readOnly} />;
    } else if (tab === "accounts") {
      const { agency, reportingLogins } = await loadPortalAccounts(me.agencyId);
      body = (
        <AgencyAccounts
          host="portal"
          agency={agency}
          reportingLogins={reportingLogins}
          canConnectReporting={me.canWrite}
          readOnly={readOnly}
          focus={sp.focus}
        />
      );
    } else {
      const data = await loadPortalAgencySettings(me.agencyId);
      if (!data) notFound();
      if (tab === "features") {
        body = <AgencyFeatures host="portal" viewer={me.viewer} enabledModules={enabledModuleKeys()} agency={data} />;
      } else {
        body = <AgencySettings host="portal" agency={data} readOnly={readOnly} />;
      }
    }
  } else if (tab === "playbook") {
    const playbook = await readAgencyPlaybook(me.agencyId);
    body = <AgencyPlaybookCard key={me.agencyId} agencyId={me.agencyId} initial={playbook} />;
  } else if (tab === "intake") {
    body = <AgencyIntakeSection agencyId={me.agencyId} />;
  } else if (tab === "team") {
    body = <AgencyTeamTab rows={await listPortalAgencyUsers()} readOnly={readOnly} />;
  } else {
    const data = await loadTeamAgency(me.agencyId);
    if (!data) notFound();
    if (tab === "accounts") {
      body = (
        <>
          <AgencyHeader agency={data.agency} reportingLogins={data.reportingLogins} />
          <AgencyAccounts agency={data.agency} reportingLogins={data.reportingLogins} canConnectReporting={me.canWrite} focus={sp.focus} />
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
