"use client";

import { useCallback, useEffect, useState, useTransition } from "react";
import { toast } from "sonner";
import { formatDistanceToNow } from "date-fns";
import { Clapperboard, Loader2, ExternalLink, Copy, RotateCcw, Trash2, AlertTriangle, ChevronDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { getBlogVideo, makeBlogVideo, removeBlogVideo, type BlogVideoView } from "@/actions/blog-video";
import { VIDEO_TEMPLATES, VIDEO_TEMPLATE_LABEL, type VideoTemplate } from "@/lib/blog/video/prompt";
import { Chip, TONE } from "./shared";

const AUTO = "auto";
const POLL_MS = 20_000;

/**
 * Post panel → Video: a short 9:16 video for this post, made by the agency's
 * client-video-pack skill from the client's own photos (10-20 min). Delivered to
 * the client's Drive "Media/Edited Videos"; embedded after the first section when
 * the post is published to WordPress.
 */
export function BlogVideoCard({ postId, postOnWordPress, disabled }: { postId: string; postOnWordPress: boolean; disabled?: boolean }) {
  const [video, setVideo] = useState<BlogVideoView | null | undefined>(undefined);
  const [template, setTemplate] = useState<string>(AUTO);
  const [busy, start] = useTransition();

  const load = useCallback(() => getBlogVideo(postId).then(setVideo).catch(() => setVideo(null)), [postId]);
  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    if (video?.status !== "RENDERING") return;
    const t = setInterval(() => void load(), POLL_MS);
    return () => clearInterval(t);
  }, [video?.status, load]);

  const make = () =>
    start(async () => {
      const r = await makeBlogVideo(postId, template === AUTO ? null : (template as VideoTemplate));
      if (!r.ok) return void toast.error(r.error);
      toast.success("Making the video. It takes 10 to 20 minutes; you can close this panel.");
      await load();
    });
  const remove = () =>
    start(async () => {
      const r = await removeBlogVideo(postId);
      if (!r.ok) return void toast.error(r.error);
      await load();
    });
  const copyCaption = () => {
    if (!video) return;
    void navigator.clipboard.writeText([video.title, video.caption, video.hashtags.join(" ")].filter(Boolean).join("\n\n"));
    toast.success("Caption copied");
  };
  // YouTube allows links in the description (Instagram / TikTok captions don't): point viewers to the full post.
  const copyYoutube = () => {
    if (!video?.blogUrl) return;
    void navigator.clipboard.writeText(
      [video.caption, `Read the full guide: ${video.blogUrl}`, video.hashtags.join(" ")].filter(Boolean).join("\n\n")
    );
    toast.success("YouTube description copied, with the link to the blog post");
  };

  const canMake = !postOnWordPress && !disabled;
  const picker = (
    <Select value={template} onValueChange={setTemplate}>
      <SelectTrigger className="h-8 w-52 text-[12.5px]">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={AUTO}>Best fit for this post</SelectItem>
        {VIDEO_TEMPLATES.map((t) => (
          <SelectItem key={t} value={t}>
            {VIDEO_TEMPLATE_LABEL[t]}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );

  return (
    <section className="space-y-2.5 rounded-xl border border-border/60 p-3.5">
      <div className="flex items-center gap-2">
        <span className="grid h-7 w-7 place-items-center rounded-lg bg-violet-500/12 ring-1 ring-inset ring-violet-500/20">
          <Clapperboard className="h-3.5 w-3.5 text-violet-600 dark:text-violet-400" />
        </span>
        <p className="text-[13px] font-semibold">Video</p>
        {video?.status === "READY" && <Chip className={TONE.EMERALD}>{video.onWordPress ? "On WordPress" : "Ready"}</Chip>}
        {video?.status === "RENDERING" && <Chip className={TONE.SKY}>Making it</Chip>}
        {video?.status === "FAILED" && <Chip className={TONE.ROSE}>Failed</Chip>}
      </div>

      {video === undefined ? (
        <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
      ) : video === null ? (
        <div className="space-y-2">
          <p className="text-[12.5px] leading-relaxed text-muted-foreground">
            A short vertical video for this post, made from the client&apos;s own photos with upbeat music and captions (the
            agency&apos;s video pack). It goes to the client&apos;s Drive (Media / Edited Videos) and into the post, after the
            first section, when you publish.
          </p>
          {canMake ? (
            <div className="flex flex-wrap items-center gap-2">
              {picker}
              <Button size="sm" className="h-8 gap-1.5" disabled={busy} onClick={make}>
                {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Clapperboard className="h-3.5 w-3.5" />}
                Make a video
              </Button>
            </div>
          ) : (
            <p className="text-[12px] text-muted-foreground">
              {postOnWordPress ? "This post is already on WordPress. Videos are added before publishing." : "Not available for this post."}
            </p>
          )}
        </div>
      ) : video.status === "RENDERING" ? (
        <p className="flex items-center gap-2 text-[12.5px] text-muted-foreground">
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
          Making the video ({video.template ? VIDEO_TEMPLATE_LABEL[video.template as VideoTemplate] ?? video.template : "best fit"}), started{" "}
          {formatDistanceToNow(new Date(video.startedAt), { addSuffix: true })}. Usually 10 to 20 minutes.
        </p>
      ) : video.status === "FAILED" ? (
        <div className="space-y-2">
          <p className="flex items-start gap-1.5 text-[12.5px] text-rose-700 dark:text-rose-300">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            {video.error ?? "The video couldn't be made."}
          </p>
          {canMake && (
            <div className="flex flex-wrap items-center gap-2">
              {picker}
              <Button size="sm" variant="outline" className="h-8 gap-1.5" disabled={busy} onClick={make}>
                <RotateCcw className="h-3.5 w-3.5" /> Try again
              </Button>
            </div>
          )}
        </div>
      ) : (
        <div className="flex gap-3">
          {video.hasThumbnail && (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={`/api/blog/posts/${postId}/video/thumbnail`}
              alt={video.title ?? "Video thumbnail"}
              className="h-40 w-[90px] shrink-0 rounded-lg border border-border/60 object-cover"
            />
          )}
          <div className="min-w-0 flex-1 space-y-1.5">
            <p className="text-[13px] font-medium">{video.title}</p>
            {video.caption && <p className="whitespace-pre-wrap text-[12px] leading-relaxed text-muted-foreground">{video.caption}</p>}
            {video.hashtags.length > 0 && <p className="text-[12px] text-primary">{video.hashtags.join(" ")}</p>}
            <div className="flex flex-wrap items-center gap-1.5 pt-1">
              {video.driveUrl && (
                <Button asChild size="sm" variant="outline" className="h-7 gap-1.5 text-[12px]">
                  <a href={video.driveUrl} target="_blank" rel="noreferrer">
                    <ExternalLink className="h-3 w-3" /> Watch in Drive
                  </a>
                </Button>
              )}
              <Button size="sm" variant="ghost" className="h-7 gap-1.5 text-[12px]" onClick={copyCaption}>
                <Copy className="h-3 w-3" /> Copy caption
              </Button>
              {video.blogUrl && (
                <Button size="sm" variant="ghost" className="h-7 gap-1.5 text-[12px]" onClick={copyYoutube}>
                  <Copy className="h-3 w-3" /> Copy YouTube description
                </Button>
              )}
              {!video.onWordPress && canMake && (
                <>
                  <Button size="sm" variant="ghost" className="h-7 gap-1.5 text-[12px]" disabled={busy} onClick={make}>
                    <RotateCcw className="h-3 w-3" /> Make again
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-7 gap-1.5 text-[12px] text-muted-foreground hover:text-rose-600 dark:hover:text-rose-400"
                    disabled={busy}
                    onClick={remove}
                  >
                    <Trash2 className="h-3 w-3" /> Don&apos;t use
                  </Button>
                </>
              )}
            </div>
            {video.notes && (
              <details className="group pt-1">
                <summary className="flex cursor-pointer list-none items-center gap-1 text-[11.5px] text-muted-foreground">
                  Notes and sources <ChevronDown className="h-3 w-3 transition-transform group-open:rotate-180" />
                </summary>
                <p className="mt-1 whitespace-pre-wrap text-[11.5px] leading-relaxed text-muted-foreground">{video.notes}</p>
              </details>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
