// Tools → Business Profile: the team's cross-agency overview (spec §6.5). Each row opens the agency's
// portal Business Profile page. Team-only controls: Sync all and the unlinked locations list.
import { FeatureNotEnabled } from "@/components/shared/FeatureNotEnabled";
import { scopeAllowsFeature } from "@/lib/agencies/features";
import { getAgencyScope } from "@/lib/agencies/scope";
import { requireAdminOrManager } from "@/lib/agents/auth";
import { getGbpConfigured } from "@/actions/gbp";
import { loadToolOverview } from "@/lib/tool-pages/overview";
import { OverviewLink, ToolOverview } from "@/components/tool-pages/ToolOverview";
import { GbpSyncAllButton } from "@/components/tools/gbp/GbpTeamControls";

export const dynamic = "force-dynamic";

export default async function GbpOverviewPage() {
  await requireAdminOrManager();
  const scope = await getAgencyScope();
  if (!(await scopeAllowsFeature(scope, "tool:gbp"))) return <FeatureNotEnabled />;
  const [{ rows, off }, configured] = await Promise.all([loadToolOverview("gbp", scope), getGbpConfigured()]);
  return (
    <ToolOverview
      tool="gbp"
      title="Business Profile"
      rows={rows}
      off={off}
      actions={
        configured ? (
          <>
            <OverviewLink href="/tools/gbp/unlinked">Unlinked locations</OverviewLink>
            <GbpSyncAllButton />
          </>
        ) : null
      }
    />
  );
}
