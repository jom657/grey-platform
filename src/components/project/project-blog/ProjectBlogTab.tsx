"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Loader2, Newspaper, ArrowUpRight, Search } from "lucide-react";
import { getProjectBlog, type ProjectBlogData } from "@/actions/blog-tracker";
import { listKeywordResearch } from "@/actions/blog-research";
import { TrackerTable, ClientTrackerTable } from "@/components/tools/content/TrackerTable";
import { KeywordsView } from "@/components/tools/content/KeywordsView";
import { BlogPostPanel } from "@/components/tools/content/BlogPostPanel";

type Research = Awaited<ReturnType<typeof listKeywordResearch>>;

function SectionHeader({ icon: Icon, title, right }: { icon: typeof Newspaper; title: string; right?: React.ReactNode }) {
  return (
    <div className="flex items-center gap-2.5">
      <Icon className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400" />
      <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">{title}</p>
      <div className="h-px flex-1 bg-gradient-to-r from-border/80 to-transparent" />
      {right}
    </div>
  );
}

/**
 * Project → Blog: the client's blog tracker (MagnetOS's "Blogs" tab). Team sees
 * every column and, as ADMIN/MANAGER, the keyword lists to approve and the posts
 * to open. CLIENT users get a read-only list of planned / in review / published.
 */
export function ProjectBlogTab({ projectId }: { projectId: string }) {
  const [data, setData] = useState<ProjectBlogData | null>(null);
  const [research, setResearch] = useState<Research | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);

  const apply = useCallback(async (d: ProjectBlogData) => {
    setData(d);
    if (d.view === "team" && d.canManage) setResearch(await listKeywordResearch(d.clientAccountId));
  }, []);
  const load = useCallback(
    () =>
      getProjectBlog(projectId)
        .then(apply)
        .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e))),
    [projectId, apply]
  );

  useEffect(() => {
    getProjectBlog(projectId)
      .then(apply)
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  }, [projectId, apply]);

  if (error) return <p className="px-3 py-6 text-[13px] text-muted-foreground md:px-6">Couldn&apos;t load the blog: {error}</p>;
  if (!data)
    return (
      <div className="flex justify-center py-14">
        <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
      </div>
    );
  if (data.view === "none")
    return (
      <p className="px-3 py-6 text-[13px] text-muted-foreground md:px-6">
        This project isn&apos;t linked to a client yet, so there&apos;s no blog to track.
      </p>
    );

  if (data.view === "client")
    return (
      <div className="space-y-4 px-3 py-5 md:px-6 md:py-6">
        <div>
          <h2 className="text-[16px] font-semibold tracking-tight">Blog posts</h2>
          <p className="mt-1 text-[13px] text-muted-foreground">
            The articles planned and published on your website, with a link once each one is live.
          </p>
        </div>
        <ClientTrackerTable rows={data.rows} />
      </div>
    );

  const counts = {
    published: data.rows.filter((r) => r.status === "PUBLISHED").length,
    inProgress: data.rows.filter((r) => r.status === "DRAFT" || r.status === "FAILED").length,
    planned: data.rows.filter((r) => r.status === "IDEA_TIER_1" || r.status === "QUEUED").length,
  };

  return (
    <div className="space-y-6 px-3 py-5 md:px-6 md:py-6">
      <section className="space-y-3">
        <SectionHeader
          icon={Newspaper}
          title="Blog tracker"
          right={
            <p className="text-[12px] tabular-nums text-muted-foreground">
              <span className="font-semibold text-emerald-700 dark:text-emerald-300">{counts.published} published</span> ·{" "}
              {counts.inProgress} in review · {counts.planned} planned
            </p>
          }
        />
        <TrackerTable rows={data.rows} onOpen={data.canManage ? setOpenId : undefined} />
        {data.canManage && (
          <Link
            href="/tools/content"
            className="inline-flex items-center gap-1 text-[12px] text-primary underline-offset-2 hover:underline"
          >
            Create posts and change Blog settings in Tools → Content
            <ArrowUpRight className="h-3 w-3" />
          </Link>
        )}
      </section>

      {data.canManage && research && (
        <section className="space-y-3">
          <SectionHeader icon={Search} title="Keyword research" />
          <KeywordsView
            initialRuns={research}
            clients={[{ id: data.clientAccountId, businessName: data.clientName }]}
            fixedClientId={data.clientAccountId}
          />
        </section>
      )}

      {openId && (
        <BlogPostPanel key={openId} id={openId} onOpenChange={(o) => !o && setOpenId(null)} onChanged={() => void load()} />
      )}
    </div>
  );
}
