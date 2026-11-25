import { FeatureNotEnabled } from "@/components/shared/FeatureNotEnabled";
import { scopeAllowsFeature } from "@/lib/agencies/features";
import { getAgencyScope } from "@/lib/agencies/scope";
import { Newspaper } from "lucide-react";
import { requireAdminOrManager } from "@/lib/agents/auth";
import { listBlogClients } from "@/actions/blog";
import { getContentData } from "@/actions/blog-content";
import { ContentView } from "@/components/tools/content/ContentView";
import { YoutubeConnectToast } from "@/components/tools/content/YoutubeConnectToast";
import { MetaConnectToast } from "@/components/tools/content/MetaConnectToast";
import { SocialConnectToast } from "@/components/tools/content/SocialConnectToast";

export const dynamic = "force-dynamic";

export default async function ContentPage({
  searchParams,
}: {
  searchParams: Promise<{ youtube?: string; meta?: string; social?: string; status?: string; code?: string }>;
}) {
  await requireAdminOrManager(); // any team role (blocks CLIENT)
  if (!(await scopeAllowsFeature(await getAgencyScope(), "tool:content"))) return <FeatureNotEnabled />;
  const [{ youtube, meta, social, status, code }, clients, content] = await Promise.all([searchParams, listBlogClients(), getContentData()]);
  const youtubeStatus = youtube === "connected" || youtube === "error" ? youtube : null;
  const metaStatus = meta === "connected" || meta === "pick" || meta === "error" ? meta : null;
  const socialStatus = status === "connected" || status === "pick" || status === "error" ? status : null;

  return (
    <div className="mx-auto max-w-[1440px] p-4 sm:p-6 lg:p-8 space-y-6">
      <YoutubeConnectToast status={youtubeStatus} code={code ?? null} />
      <MetaConnectToast status={metaStatus} code={code ?? null} />
      <SocialConnectToast provider={social ?? null} status={socialStatus} code={code ?? null} />
      <header className="space-y-3">
        <div className="flex items-center gap-2.5">
          <p className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.16em] text-sky-600 dark:text-sky-400">
            <Newspaper className="h-3.5 w-3.5" />
            Tools · Content
          </p>
          <div className="flex-1 h-px bg-gradient-to-r from-sky-500/40 via-border/60 to-transparent" />
        </div>
        <div>
          <h1 className="text-[28px] sm:text-[32px] font-bold tracking-tight leading-none">Content</h1>
          <p className="mt-2 max-w-2xl text-[13.5px] text-muted-foreground leading-relaxed">
            Every client&apos;s blog posts and ideas. Each one has a button for its next step.
          </p>
        </div>
      </header>

      <ContentView initial={content} clients={clients} />
    </div>
  );
}
