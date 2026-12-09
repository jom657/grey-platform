// Tools → LSA: the team's cross-agency overview (spec §6.5). Each row opens the agency's portal LSA
// page, where the team manages clients, settings and leads. Old /tools/lsa/<id> links redirect there.
import { FeatureNotEnabled } from "@/components/shared/FeatureNotEnabled";
import { scopeAllowsFeature } from "@/lib/agencies/features";
import { getAgencyScope } from "@/lib/agencies/scope";
import { requireAdminOrManager } from "@/lib/agents/auth";
import { loadToolOverview } from "@/lib/tool-pages/overview";
import { ToolOverview } from "@/components/tool-pages/ToolOverview";

export const dynamic = "force-dynamic";

export default async function LsaOverviewPage() {
  await requireAdminOrManager();
  const scope = await getAgencyScope();
  if (!(await scopeAllowsFeature(scope, "tool:lsa"))) return <FeatureNotEnabled />;
  const { rows, off } = await loadToolOverview("lsa", scope);
  return <ToolOverview tool="lsa" title="Local Services Ads" rows={rows} off={off} />;
}
