"use client";

import { useState, useTransition } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { toast } from "sonner";
import { Check, Download, ExternalLink, Film, Loader2, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { renderFinal } from "@/actions/video-editor";
import { choosePostVersion } from "@/actions/blog-qa-video";
import { Pane, SectionHeader, StatusChip, fmtDuration } from "./video-shared";

export type VersionRow = {
  id: string;
  number: number;
  kind: string;
  durationSec: number;
  width: number;
  height: number;
  notes: string | null;
  decisions: string | null;
  hasSheet: boolean;
  driveUrl: string;
  createdAt: string;
};

/** A project made from a blog post (Tools → Content → Make Q&A video). */
export type PostLink = { title: string; onWordPress: boolean; usedVersionId: string | null; makingFinal: boolean };

export function VersionPanel({
  projectId,
  versions,
  running,
  blockedReason,
  onStarted,
  blogPost = null,
}: {
  projectId: string;
  versions: VersionRow[];
  running: boolean;
  blockedReason: string | null;
  onStarted: () => void;
  blogPost?: PostLink | null;
}) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [starting, start] = useTransition();
  const v = versions.find((x) => x.id === selectedId) ?? versions[0] ?? null;
  const hasDraft = versions.some((x) => x.kind === "DRAFT");

  const final = () =>
    start(async () => {
      const r = await renderFinal(projectId);
      if (!r.ok) {
        toast.error(r.error);
        return;
      }
      toast.success(r.pending ? "Final render queued after the current run" : "Final render started");
      onStarted();
    });

  const chooseForPost = () =>
    start(async () => {
      if (!v) return;
      const r = await choosePostVersion(v.id);
      if (!r.ok) return void toast.error(r.error);
      toast.success(r.rendering ? "Making the final. It becomes the post's video when it's done." : "This version is now the post's video");
      onStarted();
    });

  return (
    <Pane>
      <SectionHeader
        icon={Film}
        title={v ? `Version ${v.number}` : "No version yet"}
        subtitle={v ? `${fmtDuration(v.durationSec)} · ${v.width}×${v.height}` : running ? "Claude is making the first draft" : "Send a message to start"}
        iconClass="bg-violet-500/12 text-violet-600 dark:text-violet-400 ring-violet-500/25"
        action={
          versions.length > 1 ? (
            <Select value={v?.id} onValueChange={setSelectedId}>
              <SelectTrigger className="h-8 w-[130px]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {versions.map((x) => (
                  <SelectItem key={x.id} value={x.id}>
                    v{x.number}
                    {x.kind === "FINAL" ? " · final" : ""}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : v ? (
            <StatusChip status={v.kind} />
          ) : null
        }
      />

      {v ? (
        <div className="space-y-4">
          <div className="flex justify-center overflow-hidden rounded-xl bg-black ring-1 ring-border/60">
            <video
              key={v.id}
              controls
              preload="metadata"
              poster={`/api/video/versions/${v.id}/stream?f=thumb`}
              src={`/api/video/versions/${v.id}/stream?f=video`}
              className="max-h-[60vh] w-auto max-w-full"
            />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button asChild size="sm" variant="outline" className="gap-1.5">
              <a href={`/api/video/versions/${v.id}/stream?f=video&download=1`}>
                <Download className="h-4 w-4" /> Download
              </a>
            </Button>
            <Button asChild size="sm" variant="outline" className="gap-1.5">
              <a href={v.driveUrl} target="_blank" rel="noreferrer">
                <ExternalLink className="h-4 w-4" /> Open in Drive
              </a>
            </Button>
            <div className="flex-1" />
            {blogPost && !blogPost.onWordPress && v.id === versions[0]?.id && (
              blogPost.usedVersionId === v.id ? (
                <span className="flex items-center gap-1.5 text-[12.5px] text-emerald-700 dark:text-emerald-300">
                  <Check className="h-4 w-4" /> The post&apos;s video
                </span>
              ) : blogPost.makingFinal ? (
                <span className="flex items-center gap-1.5 text-[12.5px] text-muted-foreground">
                  <Loader2 className="h-4 w-4 animate-spin" /> Making the final for the post
                </span>
              ) : (
                <Button size="sm" variant="outline" className="gap-1.5" onClick={chooseForPost} disabled={starting || running || !!blockedReason}>
                  <Check className="h-4 w-4" /> Use for post
                </Button>
              )
            )}
            <Button size="sm" className="gap-1.5" onClick={final} disabled={!hasDraft || starting || !!blockedReason}>
              {starting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
              Render final
            </Button>
          </div>
          {v.hasSheet && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={`/api/video/versions/${v.id}/stream?f=sheet`} alt={`Frames from version ${v.number}`} className="w-full rounded-lg ring-1 ring-border/60" loading="lazy" />
          )}
          {(v.decisions || v.notes) && (
            <div className="prose prose-sm max-w-none space-y-2 text-[12.5px] dark:prose-invert prose-p:my-1 prose-ul:my-1">
              {v.decisions && (
                <>
                  <p className="!mb-0 text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">Decisions Claude made</p>
                  <ReactMarkdown remarkPlugins={[remarkGfm]}>{v.decisions}</ReactMarkdown>
                </>
              )}
              {v.notes && (
                <>
                  <p className="!mb-0 text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">Notes</p>
                  <ReactMarkdown remarkPlugins={[remarkGfm]}>{v.notes}</ReactMarkdown>
                </>
              )}
            </div>
          )}
        </div>
      ) : (
        <div className="flex aspect-video items-center justify-center rounded-xl bg-muted/50 ring-1 ring-inset ring-border/50">
          {running ? (
            <span className="flex items-center gap-2 text-[13px] text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" /> First draft on the way (usually 10-30 min)
            </span>
          ) : (
            <span className="text-[13px] text-muted-foreground">No version yet</span>
          )}
        </div>
      )}
    </Pane>
  );
}
