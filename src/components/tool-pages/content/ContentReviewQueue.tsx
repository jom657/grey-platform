"use client";

// The To review tab of the portal's Content page: drafts waiting for approval (or edited after the
// client asked for changes) and keyword lists waiting to be chosen from, newest first. A draft opens
// the shared post panel, a list the shared Choose ideas dialog, both with the portal's actions.
import { useState } from "react";
import { useRouter } from "next/navigation";
import { FileText, ListChecks } from "lucide-react";
import type { ContentReviewItem } from "@/lib/tool-pages/content";
import type { Paged } from "@/lib/tool-pages/types";
import { BlogPostPanel } from "@/components/tools/content/BlogPostPanel";
import { ChooseIdeasDialog } from "@/components/tools/content/ChooseIdeasDialog";
import type { ContentHost } from "@/components/tools/content/content-actions";
import { ToolPager } from "../ToolPager";
import { portalBlogPostActions, portalChooserActions } from "./portal-content-actions";

function when(iso: string): string {
  // Fixed time zone so server and browser render the same text.
  return new Date(iso).toLocaleDateString("en-US", { timeZone: "UTC", month: "short", day: "numeric", year: "numeric" });
}

type Open = { kind: "post" | "research"; id: string };

export function ContentReviewQueue({
  paged,
  canWrite,
  host,
}: {
  paged: Paged<ContentReviewItem>;
  canWrite: boolean;
  host: ContentHost;
}) {
  const router = useRouter();
  const [open, setOpen] = useState<Open | null>(null);
  const close = () => setOpen(null);

  return (
    <div className="space-y-3">
      <ul className="divide-y divide-border rounded-lg border border-border bg-card">
        {paged.items.map((item) => (
          <li key={`${item.kind}-${item.id}`}>
            <button
              type="button"
              onClick={() => setOpen({ kind: item.kind, id: item.id })}
              className="flex w-full items-start gap-3 p-4 text-left transition-colors hover:bg-muted/40"
            >
              {item.kind === "post" ? (
                <FileText className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
              ) : (
                <ListChecks className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
              )}
              <span className="min-w-0 flex-1 space-y-0.5">
                <span className="block text-[12px] text-muted-foreground">
                  {item.businessName} · {when(item.createdAt)}
                </span>
                <span className="block text-[13px] font-medium leading-snug text-foreground">
                  {item.kind === "post"
                    ? item.title
                    : `${item.ideas} new ${item.ideas === 1 ? "idea" : "ideas"} to choose from${item.seedTopic ? ` about ${item.seedTopic}` : ""}`}
                </span>
                <span className="block text-[12px] text-muted-foreground">
                  {item.kind === "post"
                    ? item.status === "CHANGES_REQUESTED"
                      ? "The client asked for changes"
                      : "Draft waiting for approval"
                    : `Keyword list for ${item.location}`}
                </span>
              </span>
              <span className="shrink-0 text-[12px] font-medium text-primary">{item.kind === "post" ? "Review" : "Choose ideas"}</span>
            </button>
          </li>
        ))}
      </ul>
      <ToolPager tab="review" paged={paged} noun="items" />

      {open?.kind === "post" ? (
        <BlogPostPanel
          key={open.id}
          id={open.id}
          actions={portalBlogPostActions}
          host={host}
          readOnly={!canWrite}
          onOpenChange={(o) => !o && close()}
          onChanged={() => router.refresh()}
        />
      ) : null}
      {open?.kind === "research" ? (
        <ChooseIdeasDialog
          key={open.id}
          researchId={open.id}
          details
          actions={portalChooserActions}
          readOnly={!canWrite}
          onOpenChange={(o) => !o && close()}
          onDone={() => router.refresh()}
        />
      ) : null}
    </div>
  );
}
