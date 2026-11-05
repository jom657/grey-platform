"use client";

import { useCallback, useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { getProjectBlog, type ProjectBlogData } from "@/actions/blog-tracker";
import { ContentView } from "@/components/tools/content/ContentView";
import { ClientBlogView } from "./ClientBlogView";

/**
 * Project → Content. The team gets the same list as Tools → Content, locked to this
 * client. CLIENT users get their own view: placements, drafts and keyword lists.
 */
export function ProjectBlogTab({ projectId }: { projectId: string }) {
  const [data, setData] = useState<ProjectBlogData | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(
    () =>
      getProjectBlog(projectId)
        .then(setData)
        .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e))),
    [projectId]
  );

  useEffect(() => {
    getProjectBlog(projectId)
      .then(setData)
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  }, [projectId]);

  if (error)
    return <p className="px-3 py-6 text-[13px] text-muted-foreground md:px-6">Couldn&apos;t load the blog: {error}</p>;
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

  return (
    <div className="px-3 py-5 md:px-6 md:py-6">
      <ContentView
        initial={data.content}
        clients={[{ id: data.clientAccountId, businessName: data.clientName }]}
        fixedClient={{ id: data.clientAccountId, name: data.clientName }}
      />
    </div>
  );
}
