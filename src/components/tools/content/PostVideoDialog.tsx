"use client";

import { useCallback, useEffect, useState, useTransition } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { formatDistanceToNow } from "date-fns";
import { Check, Clock, ExternalLink, Facebook, Instagram, Loader2, Pencil, Youtube, type LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { getPostVideoDialog, postBlogVideo, type PostVideoDialogView } from "@/actions/blog-qa-video";
import { canTick, dialogPlan, VIDEO_CHANNEL_LABEL, type VideoChannel } from "@/lib/blog/video-post-plan";
import type { ChannelView } from "@/lib/blog/video-posts";

const POLL_MS = 15_000;
const ICON: Record<VideoChannel, LucideIcon> = { YOUTUBE: Youtube, FACEBOOK: Facebook, INSTAGRAM: Instagram };

const BLOCK_NOTE: Partial<Record<NonNullable<ChannelView["block"]>, string>> = {
  NO_INSTAGRAM: "No Instagram linked to the Page",
  NOT_SET_UP: "Not set up on the server",
  PICK_PAGE: "Pick the Page in Blog settings",
};

/**
 * Tools → Content → a post's video icon: watch any version, tick where it goes,
 * one button. A draft is made final first and posts on its own when it lands.
 */
export function PostVideoDialog({
  postId,
  onOpenChange,
  onChanged,
  onOpenSettings,
}: {
  postId: string;
  onOpenChange: (open: boolean) => void;
  onChanged: () => void;
  onOpenSettings: (clientAccountId: string) => void;
}) {
  const [view, setView] = useState<PostVideoDialogView | null | undefined>(undefined);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [ticked, setTicked] = useState<VideoChannel[] | null>(null);
  const [busy, start] = useTransition();

  const load = useCallback(
    () =>
      getPostVideoDialog(postId)
        .then((v) => {
          setView(v);
          if (!v) return;
          // First load picks the defaults; later loads (polling) keep what the person chose.
          setSelectedId((s) => s ?? v.usedVersionId ?? v.versions[0]?.id ?? null);
          setTicked((t) => t ?? (v.waiting.length ? v.waiting : v.channels.filter((c) => canTick(c.state)).map((c) => c.channel)));
        })
        .catch(() => setView(null)),
    [postId]
  );

  useEffect(() => {
    void load();
  }, [load]);
  const working = !!view && (view.makingFinal || !!view.project?.running || view.channels.some((c) => c.state === "posting"));
  useEffect(() => {
    if (!working) return;
    const t = setInterval(() => void load(), POLL_MS);
    return () => clearInterval(t);
  }, [working, load]);

  const plan = view
    ? dialogPlan({
        versions: view.versions,
        usedVersionId: view.usedVersionId,
        hasVideo: view.hasVideo,
        makingFinal: view.makingFinal,
        onWordPress: view.onWordPress,
        selectedId,
        ticked: ticked ?? [],
        channels: view.channels,
      })
    : null;
  const selected = view?.versions.find((v) => v.id === selectedId) ?? null;

  const toggle = (c: VideoChannel, on: boolean) => setTicked((t) => (on ? [...new Set([...(t ?? []), c])] : (t ?? []).filter((x) => x !== c)));

  const submit = () =>
    start(async () => {
      if (!plan) return;
      const r = await postBlogVideo(postId, plan.versionId, ticked ?? []);
      if (!r.ok) return void toast.error(r.error);
      const where = r.channels.map((c) => VIDEO_CHANNEL_LABEL[c]).join(", ");
      toast.success(
        r.rendering
          ? r.channels.length
            ? `Making the final version. It posts to ${where} when it's done`
            : "Making the final version"
          : r.channels.length
            ? `Posting to ${where}`
            : "Saved"
      );
      if (r.skipped.length) toast.warning(`Not posted to ${r.skipped.map((c) => VIDEO_CHANNEL_LABEL[c]).join(", ")}: it isn't connected`);
      onChanged();
      onOpenChange(false);
    });

  return (
    // The overlay sits outside the content; stop clicks here so they don't reach the row behind.
    <span onClick={(e) => e.stopPropagation()}>
      <Dialog open onOpenChange={onOpenChange}>
        <DialogContent className="sm:max-w-[640px]">
          <DialogHeader>
            <DialogTitle>Post video</DialogTitle>
            <DialogDescription className="line-clamp-1">{view?.title ?? "Loading"}</DialogDescription>
          </DialogHeader>

          {view === undefined ? (
            <div className="grid h-60 place-items-center">
              <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
            </div>
          ) : view === null ? (
            <p className="py-6 text-center text-[13px] text-muted-foreground">This post couldn&apos;t be loaded. Close this and try again.</p>
          ) : (
            <div className="grid gap-5 sm:grid-cols-[150px_minmax(0,1fr)]">
              <Player postId={postId} versionId={selected?.id ?? null} hasVideo={view.hasVideo} running={!!view.project?.running} />

              <div className="min-w-0 space-y-4">
                {view.versions.length > 0 && (
                  <section>
                    <p className="mb-1.5 text-[12px] font-medium text-muted-foreground">Versions</p>
                    <div role="radiogroup" aria-label="Versions" className="max-h-44 space-y-1 overflow-y-auto pr-1">
                      {view.versions.map((v) => {
                        const on = v.id === selectedId;
                        const used = v.id === view.usedVersionId;
                        return (
                          <button
                            key={v.id}
                            type="button"
                            role="radio"
                            aria-checked={on}
                            onClick={() => setSelectedId(v.id)}
                            className={`flex w-full items-center gap-2 rounded-lg border px-2.5 py-1.5 text-left text-[12.5px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                              on ? "border-primary/60 bg-primary/10" : "border-border/60 hover:bg-muted/50"
                            }`}
                          >
                            <span className="font-medium">Version {v.number}</span>
                            <span className="text-muted-foreground">{v.kind === "FINAL" ? "final" : "draft"}</span>
                            {used && (
                              <span className="flex items-center gap-1 text-emerald-700 dark:text-emerald-300">
                                <Check className="h-3 w-3" /> in the post
                              </span>
                            )}
                            <span className="ml-auto shrink-0 text-[11.5px] text-muted-foreground">
                              {formatDistanceToNow(new Date(v.createdAt), { addSuffix: true })}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </section>
                )}

                <section>
                  <p className="mb-1.5 text-[12px] font-medium text-muted-foreground">Post to</p>
                  <ul className="divide-y divide-border/50 rounded-lg border border-border/60">
                    {view.channels.map((c) => (
                      <ChannelRow
                        key={c.channel}
                        c={c}
                        checked={(ticked ?? []).includes(c.channel)}
                        onCheck={(on) => toggle(c.channel, on)}
                        onConnect={() => {
                          onOpenChange(false);
                          onOpenSettings(view.clientAccountId);
                        }}
                      />
                    ))}
                  </ul>
                </section>
              </div>
            </div>
          )}

          {view && plan && (
            <DialogFooter className="items-center gap-2 sm:justify-between">
              <p className="text-[12px] leading-snug text-muted-foreground sm:max-w-[60%]">{plan.note}</p>
              <div className="flex shrink-0 items-center gap-2">
                {view.project && (
                  <Button asChild variant="ghost" size="sm" className="h-8 gap-1.5">
                    <Link href={`/tools/video/${view.project.id}`}>
                      <Pencil className="h-3.5 w-3.5" /> Ask for changes
                    </Link>
                  </Button>
                )}
                <Button size="sm" className="h-8 gap-1.5" disabled={busy || !plan.canSubmit} onClick={submit}>
                  {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  {plan.label}
                </Button>
              </div>
            </DialogFooter>
          )}
        </DialogContent>
      </Dialog>
    </span>
  );
}

function Player({ postId, versionId, hasVideo, running }: { postId: string; versionId: string | null; hasVideo: boolean; running: boolean }) {
  const frame = "mx-auto h-[266px] w-[150px] rounded-xl border border-border/60 bg-black";
  if (versionId)
    return (
      <video
        key={versionId}
        src={`/api/video/versions/${versionId}/stream?f=video`}
        poster={`/api/video/versions/${versionId}/stream?f=thumb`}
        controls
        preload="none"
        className={`${frame} object-contain`}
      />
    );
  if (hasVideo)
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={`/api/blog/posts/${postId}/video/thumbnail`} alt="The post's video" className={`${frame} object-cover`} />;
  return (
    <div className={`${frame} grid place-items-center bg-muted/40 p-3 text-center text-[12px] text-muted-foreground`}>
      {running ? (
        <span className="flex flex-col items-center gap-2">
          <Loader2 className="h-4 w-4 animate-spin" />
          Making the first version. Usually 10 to 30 minutes.
        </span>
      ) : (
        "No version yet"
      )}
    </div>
  );
}

function ChannelRow({
  c,
  checked,
  onCheck,
  onConnect,
}: {
  c: ChannelView;
  checked: boolean;
  onCheck: (on: boolean) => void;
  onConnect: () => void;
}) {
  const Icon = ICON[c.channel];
  const tickable = canTick(c.state);
  const id = `post-video-${c.channel}`;
  return (
    <li className="flex min-h-10 items-center gap-2.5 px-2.5 py-1.5 text-[12.5px]">
      <Checkbox id={id} checked={tickable && checked} disabled={!tickable} onCheckedChange={(v) => onCheck(v === true)} />
      <label htmlFor={id} className={`flex min-w-0 flex-1 items-center gap-2 ${tickable ? "cursor-pointer" : "text-muted-foreground"}`}>
        <Icon className="h-3.5 w-3.5 shrink-0" />
        <span className="font-medium">{VIDEO_CHANNEL_LABEL[c.channel]}</span>
        {c.account && <span className="truncate text-muted-foreground">{c.account}</span>}
      </label>
      <span className="shrink-0 text-[11.5px]">
        {c.state === "posted" ? (
          c.url ? (
            <a href={c.url} target="_blank" rel="noreferrer" className="flex items-center gap-1 text-emerald-700 hover:underline dark:text-emerald-300">
              <Check className="h-3 w-3" /> Posted <ExternalLink className="h-3 w-3" />
            </a>
          ) : (
            <span className="flex items-center gap-1 text-emerald-700 dark:text-emerald-300">
              <Check className="h-3 w-3" /> Posted
            </span>
          )
        ) : c.state === "posting" ? (
          <span className="flex items-center gap-1 text-sky-700 dark:text-sky-300">
            <Loader2 className="h-3 w-3 animate-spin" /> Posting
          </span>
        ) : c.state === "connect" || c.block === "BROKEN" ? (
          <button type="button" onClick={onConnect} className="font-medium text-primary hover:underline">
            {c.block === "BROKEN" ? "Reconnect" : "Connect"}
          </button>
        ) : c.state === "fix" ? (
          <span className="text-amber-700 dark:text-amber-300">{(c.block && BLOCK_NOTE[c.block]) ?? "Can't post here"}</span>
        ) : c.error ? (
          <span title={c.error} className="max-w-[11rem] truncate text-rose-700 dark:text-rose-300">
            Last try failed
          </span>
        ) : c.state === "after_post" ? (
          <span className="flex items-center gap-1 text-muted-foreground">
            <Clock className="h-3 w-3" /> After the post is live
          </span>
        ) : null}
      </span>
    </li>
  );
}
