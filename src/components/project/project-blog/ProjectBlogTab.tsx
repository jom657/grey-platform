"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  Loader2,
  Newspaper,
  ArrowUpRight,
  Search,
  Download,
} from "lucide-react";
import { getProjectBlog, type ProjectBlogData } from "@/actions/blog-tracker";
import { listKeywordResearch } from "@/actions/blog-research";
import {
  TrackerTable,
  downloadTrackerCsv,
  removeTrackerTopic,
} from "@/components/tools/content/TrackerTable";
import { ClientBlogView } from "./ClientBlogView";
import { KeywordsView } from "@/components/tools/content/KeywordsView";
import { BlogPostPanel } from "@/components/tools/content/BlogPostPanel";
import type { PanelFocus } from "@/lib/blog/placement-actions";
import { needsYouKeys, type NeedsYouKey } from "@/lib/blog/needs-you";
import { NeedsYouStrip } from "@/components/tools/content/NeedsYouStrip";

type Research = Awaited<ReturnType<typeof listKeywordResearch>>;

function SectionHeader({
  icon: Icon,
  title,
  right,
}: {
  icon: typeof Newspaper;
  title: string;
  right?: React.ReactNode;
}) {
  return (
    <div className="flex items-center gap-2.5">
      <Icon className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400" />
      <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
        {title}
      </p>
      <div className="h-px flex-1 bg-gradient-to-r from-border/80 to-transparent" />
      {right}
    </div>
  );
}

/**
 * Project → Content: the client's blog tracker (MagnetOS's "Blogs" tab). Team sees
 * every column and, as ADMIN/MANAGER, the keyword lists to approve and the posts
 * to open. CLIENT users get a read-only list of planned / in review / published.
 */
export function ProjectBlogTab({ projectId }: { projectId: string }) {
  const [data, setData] = useState<ProjectBlogData | null>(null);
  const [research, setResearch] = useState<Research | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<{ id: string; focus?: PanelFocus } | null>(null);
  const [filter, setFilter] = useState<NeedsYouKey | null>(null);

  const apply = useCallback(async (d: ProjectBlogData) => {
    setData(d);
    if (d.view === "team" && d.canManage)
      setResearch(await listKeywordResearch(d.clientAccountId));
  }, []);
  const load = useCallback(
    () =>
      getProjectBlog(projectId)
        .then(apply)
        .catch((e: unknown) =>
          setError(e instanceof Error ? e.message : String(e)),
        ),
    [projectId, apply],
  );

  useEffect(() => {
    getProjectBlog(projectId)
      .then(apply)
      .catch((e: unknown) =>
        setError(e instanceof Error ? e.message : String(e)),
      );
  }, [projectId, apply]);

  if (error)
    return (
      <p className="px-3 py-6 text-[13px] text-muted-foreground md:px-6">
        Couldn&apos;t load the blog: {error}
      </p>
    );
  if (!data)
    return (
      <div className="flex justify-center py-14">
        <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
      </div>
    );
  if (data.view === "none")
    return (
      <p className="px-3 py-6 text-[13px] text-muted-foreground md:px-6">
        This project isn&apos;t linked to a client yet, so there&apos;s no blog
        to track.
      </p>
    );

  if (data.view === "client")
    return (
      <ClientBlogView
        projectId={projectId}
        rows={data.rows}
        counts={data.counts}
        drafts={data.drafts}
        keywordLists={data.keywordLists}
        canPostNow={data.canPostNow}
        onChanged={() => void load()}
      />
    );

  const counts = {
    published: data.rows.filter((r) => r.status === "PUBLISHED").length,
    inProgress: data.rows.filter((r) =>
      [
        "DRAFT",
        "FAILED",
        "WITH_CLIENT",
        "CHANGES_REQUESTED",
        "APPROVED",
      ].includes(r.status),
    ).length,
    planned: data.rows.filter(
      (r) => r.status === "IDEA_TIER_1" || r.status === "QUEUED",
    ).length,
  };

  return (
    <div className="space-y-6 px-3 py-5 md:px-6 md:py-6">
      <section className="space-y-3">
        <SectionHeader
          icon={Newspaper}
          title="Blog tracker"
          right={
            <div className="flex items-center gap-3">
              <button
                type="button"
                disabled={data.rows.length === 0}
                onClick={() => downloadTrackerCsv(data.rows, data.clientName)}
                className="inline-flex items-center gap-1 text-[12px] font-medium text-muted-foreground hover:text-foreground disabled:opacity-40"
              >
                <Download className="h-3.5 w-3.5" /> CSV
              </button>
              <p className="text-[12px] tabular-nums text-muted-foreground">
                <span className="font-semibold text-emerald-700 dark:text-emerald-300">
                  {counts.published} published
                </span>{" "}
                · {counts.inProgress} in review · {counts.planned} planned
              </p>
            </div>
          }
        />
        <NeedsYouStrip
          counts={data.needsYou}
          active={filter}
          onSelect={(k) => {
            if (k === "KEYWORDS")
              return void document.getElementById("keyword-research")?.scrollIntoView({ behavior: "smooth", block: "start" });
            setFilter(k);
          }}
        />
        <TrackerTable
          rows={filter ? data.rows.filter((r) => needsYouKeys(r).includes(filter)) : data.rows}
          onOpen={data.canManage ? (id, focus) => setOpen({ id, focus }) : undefined}
          onChanged={() => void load()}
          onRemove={
            data.canManage
              ? (id) => removeTrackerTopic(id, () => void load())
              : undefined
          }
        />
        {data.canManage && (
          <Link
            href="/tools/content"
            className="inline-flex items-center gap-1 text-[12px] text-primary underline-offset-2 hover:underline"
          >
            {data.canEditSettings
              ? "Create posts and change Blog settings in Tools → Content"
              : "Create posts in Tools → Content"}
            <ArrowUpRight className="h-3 w-3" />
          </Link>
        )}
      </section>

      {data.canManage && research && (
        <section id="keyword-research" className="scroll-mt-4 space-y-3">
          <SectionHeader icon={Search} title="Keyword research" />
          <KeywordsView
            initialRuns={research}
            clients={[
              { id: data.clientAccountId, businessName: data.clientName },
            ]}
            fixedClientId={data.clientAccountId}
          />
        </section>
      )}

      {open && (
        <BlogPostPanel
          key={`${open.id}:${open.focus ?? ""}`}
          id={open.id}
          focus={open.focus}
          onOpenChange={(o) => !o && setOpen(null)}
          onChanged={() => void load()}
        />
      )}
    </div>
  );
}
