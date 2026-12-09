// Tools → Content: the team's cross-agency overview (spec §6.5). Each row opens the agency's portal
// Content page. The writing rules (House rules) and the run settings live on Automations → Blog &
// Social → Settings, linked from the header for ADMIN / MANAGER (that page is theirs only). The
// YouTube / Meta / social sign-ins still return here, so their result toasts stay.
import { FeatureNotEnabled } from "@/components/shared/FeatureNotEnabled";
import { scopeAllowsFeature } from "@/lib/agencies/features";
import { getAgencyScope } from "@/lib/agencies/scope";
import { requireAdminOrManager } from "@/lib/agents/auth";
import { BLOG_AUTOMATION_KEY } from "@/lib/blog/constants";
import { loadToolOverview } from "@/lib/tool-pages/overview";
import { OverviewLink, ToolOverview } from "@/components/tool-pages/ToolOverview";
import { YoutubeConnectToast } from "@/components/tools/content/YoutubeConnectToast";
import { MetaConnectToast } from "@/components/tools/content/MetaConnectToast";
import { SocialConnectToast } from "@/components/tools/content/SocialConnectToast";

export const dynamic = "force-dynamic";

export default async function ContentOverviewPage({
  searchParams,
}: {
  searchParams: Promise<{ youtube?: string; meta?: string; social?: string; status?: string; code?: string }>;
}) {
  const { role } = await requireAdminOrManager(); // any team role (blocks CLIENT)
  const scope = await getAgencyScope();
  if (!(await scopeAllowsFeature(scope, "tool:content"))) return <FeatureNotEnabled />;
  const [{ youtube, meta, social, status, code }, { rows, off }] = await Promise.all([searchParams, loadToolOverview("content", scope)]);
  const youtubeStatus = youtube === "connected" || youtube === "error" ? youtube : null;
  const metaStatus = meta === "connected" || meta === "pick" || meta === "error" ? meta : null;
  const socialStatus = status === "connected" || status === "pick" || status === "error" ? status : null;
  const lead = role === "ADMIN" || role === "MANAGER";

  return (
    <ToolOverview
      tool="content"
      title="Content"
      rows={rows}
      off={off}
      actions={
        lead ? (
          <OverviewLink href={`/automations/${BLOG_AUTOMATION_KEY}?tab=settings`}>Writing rules and settings</OverviewLink>
        ) : null
      }
    >
      <YoutubeConnectToast status={youtubeStatus} code={code ?? null} />
      <MetaConnectToast status={metaStatus} code={code ?? null} />
      <SocialConnectToast provider={social ?? null} status={socialStatus} code={code ?? null} />
    </ToolOverview>
  );
}
