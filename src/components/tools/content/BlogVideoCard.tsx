"use client";

import { useCallback, useEffect, useState, useTransition } from "react";
import { toast } from "sonner";
import { formatDistanceToNow } from "date-fns";
import Link from "next/link";
import { Clapperboard, Loader2, ExternalLink, Copy, RotateCcw, Trash2, AlertTriangle, ChevronDown, Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { getBlogVideo, removeBlogVideo, type BlogVideoView } from "@/actions/blog-video";
import { choosePostVersion, getPostQaVideo, makePostQaVideo, type PostQaVideoView } from "@/actions/blog-qa-video";
import { VIDEO_TEMPLATE_LABEL, type VideoTemplate } from "@/lib/blog/video/prompt";
import { Chip, TONE } from "./shared";
import { BlogYoutubeUpload } from "./BlogYoutubeUpload";
import { BlogReelShare } from "./BlogReelShare";

const POLL_MS = 20_000;
const EDITOR_TEMPLATE = "video-editor";

/**
 * Post panel → Video: a 9:16 Q&A short for this post, made in the video editor
 * ("Blog → Q&A short" preset, project linked to the post). "Use this version"
 * copies a final to the client's Drive "Media/Edited Videos"; it's embedded before
 * the post's 2nd section when the post is published to WordPress. Videos made by
 * the older client-video-pack flow still show here and still embed.
 */
export function BlogVideoCard({
  postId,
  postOnWordPress,
  disabled,
  onOpenSettings,
}: {
  postId: string;
  postOnWordPress: boolean;
  disabled?: boolean;
  onOpenSettings?: () => void;
}) {
  const [video, setVideo] = useState<BlogVideoView | null | undefined>(undefined);
  const [qa, setQa] = useState<PostQaVideoView | null>(null);
  const [ytConnected, setYtConnected] = useState(false);
  const [busy, start] = useTransition();

  const load = useCallback(
    () =>
      Promise.all([
        getBlogVideo(postId).then(setVideo).catch(() => setVideo(null)),
        getPostQaVideo(postId).then(setQa).catch(() => setQa(null)),
      ]),
    [postId]
  );
  useEffect(() => {
    void load();
  }, [load]);
  const waiting = video?.status === "RENDERING" || !!qa?.project?.running || !!qa?.makingFinal;
  useEffect(() => {
    if (!waiting) return;
    const t = setInterval(() => void load(), POLL_MS);
    return () => clearInterval(t);
  }, [waiting, load]);

  const make = () =>
    start(async () => {
      const r = await makePostQaVideo(postId);
      if (!r.ok) return void toast.error(r.error);
      toast.success("Making the Q&A video in the video editor. You can close this panel.");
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
  const choose = (versionId: string) =>
    start(async () => {
      const r = await choosePostVersion(versionId);
      if (!r.ok) return void toast.error(r.error);
      toast.success(r.rendering ? "Making the final version. It's added to the post when it's done." : "This version is now the post's video");
      await load();
    });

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
            A short vertical Q&amp;A video made from this post in the video editor, with captions and music. You can ask for
            changes there. The version you choose goes to the client&apos;s Drive (Media / Edited Videos) and into the post
            when you publish.
          </p>
          {canMake ? (
            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm" className="h-8 gap-1.5" disabled={busy} onClick={make}>
                {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Clapperboard className="h-3.5 w-3.5" />}
                Make Q&amp;A video
              </Button>
            </div>
          ) : (
            <p className="text-[12px] text-muted-foreground">
              {postOnWordPress ? "This post is already on WordPress. Use Tools → Video editor for a live post." : "Not available for this post."}
            </p>
          )}
        </div>
      ) : video.status === "RENDERING" ? (
        <p className="flex items-center gap-2 text-[12.5px] text-muted-foreground">
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
          {video.template === EDITOR_TEMPLATE ? (
            <>Making the final version for the post. It shows here when it&apos;s done.</>
          ) : (
            <>
              Making the video ({video.template ? VIDEO_TEMPLATE_LABEL[video.template as VideoTemplate] ?? video.template : "best fit"}), started{" "}
              {formatDistanceToNow(new Date(video.startedAt), { addSuffix: true })}. Usually 10 to 20 minutes.
            </>
          )}
        </p>
      ) : video.status === "FAILED" ? (
        <div className="space-y-2">
          <p className="flex items-start gap-1.5 text-[12.5px] text-rose-700 dark:text-rose-300">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            {video.error ?? "The video couldn't be made."}
          </p>
          {canMake && !qa?.project && (
            <div className="flex flex-wrap items-center gap-2">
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
            {video.template === EDITOR_TEMPLATE && qa?.usedVersionNumber && (
              <p className="text-[12px] text-muted-foreground">Version {qa.usedVersionNumber} from the video editor</p>
            )}
            {video.error && (
              <p className="flex items-start gap-1.5 text-[12px] text-amber-700 dark:text-amber-300">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                {video.error}
              </p>
            )}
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
              {video.blogUrl && !ytConnected && (
                <Button size="sm" variant="ghost" className="h-7 gap-1.5 text-[12px]" onClick={copyYoutube}>
                  <Copy className="h-3 w-3" /> Copy YouTube description
                </Button>
              )}
              {!video.onWordPress && canMake && (
                <>
                  {!qa?.project && (
                    <Button size="sm" variant="ghost" className="h-7 gap-1.5 text-[12px]" disabled={busy} onClick={make}>
                      <Clapperboard className="h-3 w-3" /> Make Q&amp;A video
                    </Button>
                  )}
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

      {video?.status === "READY" && (
        <BlogYoutubeUpload
          postId={postId}
          refreshKey={video.finishedAt ? new Date(video.finishedAt).getTime() : null}
          onConnectedChange={setYtConnected}
          onOpenSettings={onOpenSettings}
        />
      )}
      {video?.status === "READY" && (
        <BlogReelShare
          postId={postId}
          refreshKey={video.finishedAt ? new Date(video.finishedAt).getTime() : null}
          onOpenSettings={onOpenSettings}
        />
      )}

      {qa?.project && <QaProjectRow qa={qa} canChoose={canMake} busy={busy} onChoose={choose} />}
    </section>
  );
}

/** The linked video editor project: latest version, a player, and Use this version. */
function QaProjectRow({
  qa,
  canChoose,
  busy,
  onChoose,
}: {
  qa: PostQaVideoView;
  canChoose: boolean;
  busy: boolean;
  onChoose: (versionId: string) => void;
}) {
  const { project, latest } = qa;
  if (!project) return null;
  const isUsed = !!latest && qa.usedVersionNumber === latest.number;
  return (
    <div className="space-y-2 border-t border-border/60 pt-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-[12.5px] font-medium">Video editor</p>
        {project.running && <Chip className={TONE.SKY}>Working on it</Chip>}
        {latest && (
          <span className="text-[12px] text-muted-foreground">
            Latest: v{latest.number} · {latest.kind === "FINAL" ? "final" : "draft"}
          </span>
        )}
        <Button asChild size="sm" variant="outline" className="ml-auto h-7 gap-1.5 text-[12px]">
          <Link href={`/tools/video/${project.id}`}>
            <ExternalLink className="h-3 w-3" /> Open in video editor
          </Link>
        </Button>
      </div>
      {latest ? (
        <div className="flex items-end gap-3">
          <video
            key={latest.id}
            src={`/api/video/versions/${latest.id}/stream?f=video`}
            poster={`/api/video/versions/${latest.id}/stream?f=thumb`}
            controls
            preload="none"
            className="h-56 w-[126px] shrink-0 rounded-lg border border-border/60 bg-black object-contain"
          />
          <div className="space-y-1.5 pb-1">
            {isUsed ? (
              <p className="flex items-center gap-1.5 text-[12px] text-emerald-700 dark:text-emerald-300">
                <Check className="h-3.5 w-3.5" /> This is the post&apos;s video
              </p>
            ) : qa.makingFinal ? (
              <p className="flex items-center gap-1.5 text-[12px] text-muted-foreground">
                <Loader2 className="h-3.5 w-3.5 animate-spin" /> Making the final version
              </p>
            ) : (
              canChoose && (
                <Button size="sm" className="h-7 gap-1.5 text-[12px]" disabled={busy || project.running} onClick={() => onChoose(latest.id)}>
                  <Check className="h-3 w-3" /> Use this version
                </Button>
              )
            )}
            <p className="max-w-[16rem] text-[11.5px] leading-relaxed text-muted-foreground">
              Ask for changes in the video editor. Each change makes a new version here.
            </p>
          </div>
        </div>
      ) : (
        <p className="flex items-center gap-1.5 text-[12px] text-muted-foreground">
          {project.running && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
          {project.running ? "Making the first version. Usually 10 to 30 minutes." : "No version yet. Open the video editor to see why."}
        </p>
      )}
    </div>
  );
}
