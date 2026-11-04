import { Newspaper } from "lucide-react";
import { requireAdminOrManager } from "@/lib/agents/auth";
import { listBlogPosts, listBlogClients } from "@/actions/blog";
import { listKeywordResearch } from "@/actions/blog-research";
import { getBlogTracker } from "@/actions/blog-tracker";
import { BlogPostsView } from "@/components/tools/content/BlogPostsView";
import { KeywordsView } from "@/components/tools/content/KeywordsView";
import { ContentTabs, type ContentTab } from "@/components/tools/content/ContentTabs";
import { TrackerView } from "@/components/tools/content/TrackerView";
import { YoutubeConnectToast } from "@/components/tools/content/YoutubeConnectToast";
import { MetaConnectToast } from "@/components/tools/content/MetaConnectToast";

export const dynamic = "force-dynamic";

export default async function ContentPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string; youtube?: string; meta?: string; code?: string }>;
}) {
  await requireAdminOrManager(); // any team role (blocks CLIENT)
  const canEditSettings = true; // Blog settings + account connections: every team role
  const [{ tab, youtube, meta, code }, posts, clients, research, tracker] = await Promise.all([
    searchParams,
    listBlogPosts(),
    listBlogClients(),
    listKeywordResearch(),
    getBlogTracker(),
  ]);
  const youtubeStatus = youtube === "connected" || youtube === "error" ? youtube : null;
  const metaStatus = meta === "connected" || meta === "pick" || meta === "error" ? meta : null;
  const initialTab: ContentTab =
    youtubeStatus || metaStatus ? "posts" : tab === "keywords" || tab === "posts" ? tab : "tracker";

  return (
    <div className="mx-auto max-w-[1440px] p-4 sm:p-6 lg:p-8 space-y-6">
      <YoutubeConnectToast status={youtubeStatus} code={code ?? null} />
      <MetaConnectToast status={metaStatus} code={code ?? null} />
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
            Every client&apos;s blog pipeline: research and approve keywords, review and publish the posts written from them, and
            track each one from idea to published.
          </p>
        </div>
      </header>

      <ContentTabs
        initialTab={initialTab}
        pendingKeywords={research.filter((r) => r.status === "PENDING_APPROVAL").length}
        tracker={<TrackerView initial={tracker} clients={clients} />}
        keywords={<KeywordsView initialRuns={research} clients={clients} />}
        posts={<BlogPostsView initialPosts={posts} clients={clients} canEditSettings={canEditSettings} />}
      />
    </div>
  );
}
