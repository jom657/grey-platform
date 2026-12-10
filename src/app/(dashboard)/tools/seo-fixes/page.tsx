// Tools → SEO Fixes: the team's cross-agency overview (spec §6.5). Each row opens the agency's portal
// SEO Fixes page. The header keeps the team-only controls: the daily run cap (ADMIN changes it) and
// the all-client team view with its manual Scan now (portal scans are refused until detection reads
// analytics_*), for ADMIN / MANAGER.
import { FeatureNotEnabled } from "@/components/shared/FeatureNotEnabled";
import { scopeAllowsFeature } from "@/lib/agencies/features";
import { getAgencyScope } from "@/lib/agencies/scope";
import { requireAdminOrManager } from "@/lib/agents/auth";
import { loadToolOverview } from "@/lib/tool-pages/overview";
import { checkAutopilotRunAllowed } from "@/lib/seo-autopilot/limits";
import { OverviewLink, ToolOverview } from "@/components/tool-pages/ToolOverview";
import { DailyCapEditor } from "@/components/tools/seo-fixes/DailyCapEditor";

export const dynamic = "force-dynamic";

export default async function SeoFixesOverviewPage() {
  const { role } = await requireAdminOrManager(); // any team role (blocks CLIENT)
  const scope = await getAgencyScope();
  if (!(await scopeAllowsFeature(scope, "tool:seo-fixes"))) return <FeatureNotEnabled />;
  const [{ rows, off }, usage] = await Promise.all([loadToolOverview("seo-fixes", scope), checkAutopilotRunAllowed()]);
  const lead = role === "ADMIN" || role === "MANAGER";
  return (
    <ToolOverview
      tool="seo-fixes"
      title="SEO Fixes"
      rows={rows}
      off={off}
      actions={
        <>
          <span className="text-sm text-muted-foreground tabular-nums">
            {role === "ADMIN" ? <DailyCapEditor used={usage.used} cap={usage.cap} /> : <>runs today {usage.used}/{usage.cap}</>}
          </span>
          {lead ? <OverviewLink href="/tools/seo-fixes/all">All clients (team view)</OverviewLink> : null}
        </>
      }
    />
  );
}
