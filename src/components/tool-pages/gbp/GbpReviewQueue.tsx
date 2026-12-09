"use client";

// The To review tab of the portal's Business Profile page: queued posts (PostCard) and drafted review
// replies, newest first. Every action is a portal action (it checks the agency owns the item).
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Send, Star, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import {
  approvePortalGbpPost,
  discardPortalGbpPost,
  discardPortalGbpReply,
  editPortalGbpPost,
  postPortalGbpReply,
  regeneratePortalGbpPost,
} from "@/actions/portal-tools/gbp";
import type { GbpReviewItem } from "@/lib/tool-pages/gbp";
import { portalErrorText, type Paged } from "@/lib/tool-pages/types";
import { ToolPager } from "../ToolPager";
import { PostCard } from "./PostCard";
import type { GbpHost } from "./gbp-ui";

type Result = { ok: true } | { ok: false; error: string };

function Stars({ n }: { n: number }) {
  return (
    <span className="inline-flex items-center gap-0.5" aria-label={`${n} star${n === 1 ? "" : "s"}`}>
      {[1, 2, 3, 4, 5].map((i) => (
        <Star key={i} className={`h-3.5 w-3.5 ${i <= n ? "fill-amber-400 text-amber-400" : "text-muted-foreground/25"}`} />
      ))}
    </span>
  );
}

export function GbpReviewQueue({ paged, canWrite, host }: { paged: Paged<GbpReviewItem>; canWrite: boolean; host: GbpHost }) {
  const router = useRouter();
  const [busy, start] = useTransition();
  const [edits, setEdits] = useState<Record<string, string>>({});

  /** Run one action; toast the outcome and reload the page data on success. */
  function run(fn: () => Promise<Result>, success: string) {
    start(async () => {
      try {
        const res = await fn();
        if (!res.ok) {
          toast.error(res.error);
          return;
        }
        toast.success(success);
        router.refresh();
      } catch {
        toast.error(portalErrorText("other"));
      }
    });
  }

  function approve(id: string) {
    run(async () => {
      const body = edits[id];
      if (body !== undefined) {
        const saved = await editPortalGbpPost(id, { body });
        if (!saved.ok) return saved;
      }
      return approvePortalGbpPost(id);
    }, "Post published to Google");
  }

  return (
    <div className="space-y-3">
      {paged.items.map((item) =>
        item.kind === "post" ? (
          <div key={`post-${item.id}`} className="space-y-1.5">
            <p className="text-[12px] font-medium text-muted-foreground">Post for {item.businessName}</p>
            <PostCard
              post={item}
              busy={busy}
              host={host}
              readOnly={!canWrite}
              value={edits[item.id] ?? item.body}
              onEdit={(v) => setEdits((e) => ({ ...e, [item.id]: v }))}
              actions={{
                approve: () => approve(item.id),
                regenerate: () =>
                  run(async () => {
                    const res = await regeneratePortalGbpPost(item.id);
                    if (res.ok) setEdits((e) => { const n = { ...e }; delete n[item.id]; return n; });
                    return res;
                  }, "New copy written"),
                discard: () => run(() => discardPortalGbpPost(item.id), "Post discarded"),
              }}
            />
          </div>
        ) : (
          <div key={`reply-${item.id}`} className="space-y-1.5">
            <p className="text-[12px] font-medium text-muted-foreground">Reply for {item.businessName}</p>
            <div className="rounded-2xl border border-border/60 bg-card/40 p-4 space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[13px] font-semibold text-foreground">{item.reviewer}</span>
                <Stars n={item.starRating} />
              </div>
              {item.comment ? (
                <p className="rounded-xl bg-muted/40 px-3.5 py-2.5 text-[13px] leading-relaxed whitespace-pre-wrap break-words text-foreground/90">{item.comment}</p>
              ) : (
                <p className="text-[12px] italic text-muted-foreground">No written review, just a rating.</p>
              )}
              <Textarea
                aria-label="Reply text"
                value={edits[item.id] ?? item.draftText}
                onChange={(e) => setEdits((x) => ({ ...x, [item.id]: e.target.value }))}
                readOnly={!canWrite}
                rows={3}
                className="text-[13px]"
              />
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  size="sm"
                  className="h-8 gap-1.5"
                  disabled={busy || !canWrite}
                  onClick={() => run(() => postPortalGbpReply(item.id, edits[item.id] ?? item.draftText), "Reply posted to Google")}
                >
                  <Send className="h-3.5 w-3.5" />Post reply
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-8 gap-1.5 text-muted-foreground"
                  disabled={busy || !canWrite}
                  onClick={() => run(() => discardPortalGbpReply(item.id), "Draft discarded")}
                >
                  <Trash2 className="h-3.5 w-3.5" />Discard
                </Button>
              </div>
            </div>
          </div>
        ),
      )}
      <ToolPager tab="review" paged={paged} noun="items" />
    </div>
  );
}
