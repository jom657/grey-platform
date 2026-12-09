"use client";

// One queued local post: image, editable copy, Approve & publish / Regenerate / Discard.
// Shared by the team's Posts tab and the portal's To review list.
import { Send, Trash2, Wand2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Pill, type GbpHost } from "./gbp-ui";

export type PostCardPost = {
  imageUrl: string | null;
  angle?: string | null;
  ctaType?: string | null;
  ctaUrl?: string | null;
};

export type PostCardActions = { approve: () => void; regenerate: () => void; discard: () => void };

export function PostCard({ post, busy, value, onEdit, actions, host, readOnly }: {
  post: PostCardPost;
  busy: boolean;
  value: string;
  onEdit: (v: string) => void;
  actions: PostCardActions;
  host: GbpHost;
  readOnly?: boolean;
}) {
  const locked = busy || !!readOnly;
  return (
    <div className="rounded-2xl border border-border/60 bg-card/40 p-4">
      <div className="flex gap-4 flex-col sm:flex-row">
        {post.imageUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={post.imageUrl} alt="" className="h-28 w-28 shrink-0 rounded-xl object-cover ring-1 ring-inset ring-border/50" />
        ) : (
          <div className="h-28 w-28 shrink-0 rounded-xl grid place-items-center bg-muted/40 ring-1 ring-inset ring-border/50 text-center px-2">
            <span className="text-[10.5px] text-muted-foreground">No image yet</span>
          </div>
        )}
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 mb-1.5 flex-wrap">
            {post.angle && <Pill tone="sky">{post.angle}</Pill>}
            {post.ctaType && post.ctaUrl && <Pill tone="emerald">{post.ctaType.replace("_", " ")}</Pill>}
          </div>
          <Textarea value={value} onChange={(e) => onEdit(e.target.value)} rows={4} className="text-[13px]" readOnly={readOnly} aria-label="Post text" />
          <div className="mt-2.5 flex items-center gap-2 flex-wrap">
            <Button size="sm" className="h-8 gap-1.5 bg-emerald-600 hover:bg-emerald-500 text-white" disabled={locked || !post.imageUrl} onClick={actions.approve}><Send className="h-3.5 w-3.5" />Approve &amp; publish</Button>
            <Button size="sm" variant="outline" className="h-8 gap-1.5" disabled={locked} onClick={actions.regenerate}><Wand2 className="h-3.5 w-3.5" />Regenerate</Button>
            <Button size="sm" variant="ghost" className="h-8 gap-1.5 text-muted-foreground" disabled={locked} onClick={actions.discard}><Trash2 className="h-3.5 w-3.5" />Discard</Button>
            {!post.imageUrl && (
              <span className="text-[11px] text-amber-600 dark:text-amber-400">
                {host === "team"
                  ? "Add a photo to the Drive folder, then Regenerate to attach one."
                  : "This post needs a photo before it can be published. Ask your account manager to add job photos, then Regenerate."}
              </span>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
