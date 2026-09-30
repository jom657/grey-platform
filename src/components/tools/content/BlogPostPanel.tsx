"use client";

import { useCallback, useEffect, useState, useTransition } from "react";
import { toast } from "sonner";
import type { SocialChannel } from "@prisma/client";
import { Loader2, ExternalLink, Copy, Send, X, AlertTriangle, CircleAlert, Globe } from "lucide-react";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { getBlogPost, updateBlogDraft, publishBlogPostTo, rejectBlogPost } from "@/actions/blog";
import { BLOG_LIMITS, CHANNEL_LABELS, CHANNEL_LIMITS, CONNECTED_CHANNELS } from "@/lib/blog/constants";
import { Chip, POST_STATUS, SOCIAL_STATUS, driveThumb, postStatusLabel } from "./shared";

type Post = NonNullable<Awaited<ReturnType<typeof getBlogPost>>>;
type Targets = { wordpress: boolean; channels: SocialChannel[] };

// Rendered article body. The HTML was sanitized to a small tag allowlist
// (src/lib/blog/validate.ts) before it was stored, so rendering it is safe.
const ARTICLE =
  "text-[13.5px] leading-relaxed text-foreground/90 [&_h2]:mt-5 [&_h2]:text-[16px] [&_h2]:font-semibold [&_h2]:text-foreground " +
  "[&_h3]:mt-4 [&_h3]:text-[14px] [&_h3]:font-semibold [&_h3]:text-foreground [&_p]:mt-2 [&_ul]:mt-2 [&_ul]:list-disc [&_ul]:pl-5 " +
  "[&_ol]:mt-2 [&_ol]:list-decimal [&_ol]:pl-5 [&_li]:mt-1 [&_a]:text-primary [&_a]:underline [&_blockquote]:mt-3 " +
  "[&_blockquote]:border-l-2 [&_blockquote]:border-border [&_blockquote]:pl-3 [&_blockquote]:text-muted-foreground";

function Counter({ n, max, min }: { n: number; max: number; min?: number }) {
  const bad = n > max || (min !== undefined && n < min);
  return (
    <span className={`tabular-nums text-[11px] ${bad ? "text-rose-600 dark:text-rose-400" : "text-muted-foreground"}`}>
      {n}/{max}
    </span>
  );
}

/** What can still be published: WordPress (if set up and not live) + connected channels not yet posted. */
function openTargets(p: Post): Targets {
  return {
    wordpress: p.wordpressConfigured && !p.wpPostId,
    channels: p.socialPosts
      .filter((s) => CONNECTED_CHANNELS.includes(s.channel) && (s.status === "PENDING" || s.status === "FAILED"))
      .map((s) => s.channel),
  };
}

export function BlogPostPanel({
  id,
  onOpenChange,
  onChanged,
}: {
  id: string;
  onOpenChange: (o: boolean) => void;
  onChanged: () => void;
}) {
  const [post, setPost] = useState<Post | null>(null);
  const [draft, setDraft] = useState<{ title: string; meta: string; social: Partial<Record<SocialChannel, string>> }>({
    title: "",
    meta: "",
    social: {},
  });
  const [chosen, setChosen] = useState<Targets>({ wordpress: false, channels: [] });
  const [rejecting, setRejecting] = useState(false);
  const [note, setNote] = useState("");
  const [busy, startBusy] = useTransition();

  const apply = useCallback((p: Awaited<ReturnType<typeof getBlogPost>>) => {
    if (!p) return;
    setPost(p);
    setDraft({
      title: p.title,
      meta: p.metaDescription,
      social: Object.fromEntries(p.socialPosts.map((s) => [s.channel, s.text])),
    });
    setChosen(openTargets(p));
  }, []);
  const reload = useCallback(async () => apply(await getBlogPost(id)), [apply, id]);

  useEffect(() => {
    getBlogPost(id).then(apply);
  }, [id, apply]);

  if (!post) {
    return (
      <Sheet open onOpenChange={onOpenChange}>
        <SheetContent className="w-full sm:max-w-[760px]">
          <SheetHeader>
            <SheetTitle>Blog post</SheetTitle>
            <SheetDescription>Loading…</SheetDescription>
          </SheetHeader>
          <div className="flex justify-center py-10">
            <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
          </div>
        </SheetContent>
      </Sheet>
    );
  }

  const locked = post.status === "PUBLISHING" || post.status === "REJECTED";
  const metaEditable = !locked && !post.wpPostId;
  const socialEditable = (st: string) => !locked && st !== "PUBLISHED";
  const open = openTargets(post);
  const anyOpen = open.wordpress || open.channels.length > 0;
  const live = !!post.wpPostId || post.socialPosts.some((s) => s.status === "PUBLISHED");
  const dirty =
    draft.title !== post.title ||
    draft.meta !== post.metaDescription ||
    post.socialPosts.some((s) => draft.social[s.channel] !== s.text);

  const saveDraft = async () => {
    const patch: Parameters<typeof updateBlogDraft>[1] = {
      social: Object.fromEntries(
        post.socialPosts.filter((s) => s.status !== "PUBLISHED" && draft.social[s.channel] !== s.text).map((s) => [s.channel, draft.social[s.channel] ?? ""])
      ),
    };
    if (metaEditable && draft.title !== post.title) patch.title = draft.title;
    if (metaEditable && draft.meta !== post.metaDescription) patch.metaDescription = draft.meta;
    return updateBlogDraft(id, patch);
  };

  const run = (fn: () => Promise<{ ok: boolean; error?: string; status?: string }>, success: (status?: string) => string) =>
    startBusy(async () => {
      const r = await fn();
      if (!r.ok) return void toast.error(r.error ?? "Failed");
      toast.success(success(r.status));
      await reload();
      onChanged();
    });

  const publish = (targets: Targets) =>
    run(
      async () => {
        if (dirty) {
          const s = await saveDraft();
          if (!s.ok) return s;
        }
        return publishBlogPostTo(id, targets);
      },
      (status) =>
        status === "FAILED" ? "Publishing failed" : status === "PARTIAL" ? "Published, but something failed" : "Published"
    );

  const toggleChannel = (ch: SocialChannel, on: boolean) =>
    setChosen((c) => ({ ...c, channels: on ? [...c.channels, ch] : c.channels.filter((x) => x !== ch) }));

  const copy = async (text: string) => {
    await navigator.clipboard.writeText(post.wpUrl ? `${text}\n\n${post.wpUrl}` : text);
    toast.success(post.wpUrl ? "Copied with the blog link" : "Copied");
  };

  const chosenCount = (chosen.wordpress ? 1 : 0) + chosen.channels.length;
  const socialWithoutLink = !post.wpUrl && !chosen.wordpress && chosen.channels.length > 0;

  return (
    <Sheet open onOpenChange={onOpenChange}>
      <SheetContent className="w-full sm:max-w-[760px] overflow-y-auto">
        <SheetHeader>
          <SheetTitle className="pr-6">{post.title}</SheetTitle>
          <SheetDescription className="flex flex-wrap items-center gap-2">
            <span>{post.clientAccount.businessName}</span>
            <Chip className={POST_STATUS[post.status].cls}>{postStatusLabel(post.status, post.manual)}</Chip>
            {post.autoPublished && <span className="text-[11.5px]">auto-published</span>}
            {post.wpUrl && (
              <a href={post.wpUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-primary hover:underline">
                Open post <ExternalLink className="h-3 w-3" />
              </a>
            )}
          </SheetDescription>
        </SheetHeader>

        <div className="space-y-6 px-4 pb-6">
          {post.error && (
            <div className="flex gap-2 rounded-xl bg-rose-500/10 px-3 py-2.5 text-[12.5px] text-rose-700 dark:text-rose-300 ring-1 ring-inset ring-rose-500/20">
              <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" />
              <span>WordPress: {post.error}</span>
            </div>
          )}
          {post.warning && (
            <div className="flex gap-2 rounded-xl bg-amber-500/10 px-3 py-2.5 text-[12.5px] text-amber-800 dark:text-amber-300 ring-1 ring-inset ring-amber-500/20">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{post.warning}</span>
            </div>
          )}
          {post.note && <p className="rounded-xl bg-muted/60 px-3 py-2.5 text-[12.5px] text-muted-foreground">Note: {post.note}</p>}

          <section className="space-y-3">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <Label htmlFor="bp-title">Title</Label>
                <Counter n={draft.title.length} max={BLOG_LIMITS.titleMax} />
              </div>
              <Input
                id="bp-title"
                value={draft.title}
                disabled={!metaEditable}
                onChange={(e) => setDraft({ ...draft, title: e.target.value })}
                className="h-9"
              />
            </div>
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <Label htmlFor="bp-meta">Meta description</Label>
                <Counter n={draft.meta.length} max={BLOG_LIMITS.metaMax} min={BLOG_LIMITS.metaMin} />
              </div>
              <Textarea
                id="bp-meta"
                rows={2}
                value={draft.meta}
                disabled={!metaEditable}
                onChange={(e) => setDraft({ ...draft, meta: e.target.value })}
              />
            </div>
            <p className="text-[12px] text-muted-foreground">
              Keyword <span className="font-medium text-foreground">{post.keyword}</span> · slug{" "}
              <span className="font-mono text-[11.5px]">/{post.slug}</span> · topic {post.topic}
            </p>
          </section>

          <section className="space-y-3 border-t border-border/60 pt-4">
            <Label>Where it goes</Label>

            <div className="flex flex-wrap items-center gap-2 rounded-xl border border-border/60 p-3">
              <Globe className="h-4 w-4 text-muted-foreground" />
              <span className="text-[13px] font-semibold">Website (WordPress)</span>
              {post.wpPostId ? (
                <Chip className={SOCIAL_STATUS.PUBLISHED.cls}>Posted</Chip>
              ) : post.error ? (
                <Chip className={SOCIAL_STATUS.FAILED.cls}>Failed</Chip>
              ) : !post.wordpressConfigured ? (
                <span className="text-[12px] text-muted-foreground">Not set up. Add it in Blog settings.</span>
              ) : (
                <Chip className={SOCIAL_STATUS.PENDING.cls}>Not posted</Chip>
              )}
              {open.wordpress && !locked && (
                <Button size="sm" variant="outline" className="ml-auto h-7 gap-1" disabled={busy} onClick={() => publish({ wordpress: true, channels: [] })}>
                  <Send className="h-3.5 w-3.5" /> {post.error ? "Retry" : "Post now"}
                </Button>
              )}
            </div>

            {post.socialPosts.map((s) => {
              const st = SOCIAL_STATUS[s.status];
              const text = draft.social[s.channel] ?? s.text;
              const connected = CONNECTED_CHANNELS.includes(s.channel);
              const canPost = connected && !locked && (s.status === "PENDING" || s.status === "FAILED");
              return (
                <div key={s.id} className="space-y-1.5 rounded-xl border border-border/60 p-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[13px] font-semibold">{CHANNEL_LABELS[s.channel]}</span>
                    <Chip className={st.cls}>{st.label}</Chip>
                    <span className="ml-auto flex items-center gap-1.5">
                      {socialEditable(s.status) && <Counter n={text.length} max={CHANNEL_LIMITS[s.channel]} />}
                      {!connected && (
                        <Button size="sm" variant="outline" className="h-7 gap-1" onClick={() => copy(text)}>
                          <Copy className="h-3.5 w-3.5" /> Copy
                        </Button>
                      )}
                      {canPost && (
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-7 gap-1"
                          disabled={busy}
                          onClick={() => publish({ wordpress: false, channels: [s.channel] })}
                        >
                          <Send className="h-3.5 w-3.5" /> {s.status === "FAILED" ? "Retry" : "Post now"}
                        </Button>
                      )}
                      {s.status === "PUBLISHED" && s.url && (
                        <a href={s.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-[12px] text-primary hover:underline">
                          View <ExternalLink className="h-3 w-3" />
                        </a>
                      )}
                    </span>
                  </div>
                  {socialEditable(s.status) ? (
                    <Textarea
                      rows={s.channel === "X" ? 2 : 4}
                      value={text}
                      onChange={(e) => setDraft({ ...draft, social: { ...draft.social, [s.channel]: e.target.value } })}
                    />
                  ) : (
                    <p className="whitespace-pre-wrap text-[13px] text-foreground/90">{s.text}</p>
                  )}
                  {s.error && <p className="text-[12px] text-rose-600 dark:text-rose-400">{s.error}</p>}
                </div>
              );
            })}
          </section>

          <section className="space-y-3 border-t border-border/60 pt-4">
            <Label>Blog post</Label>
            {post.imageDriveFileId && (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={driveThumb(post.imageDriveFileId)}
                alt={post.title}
                className="aspect-video w-full rounded-xl border border-border/60 object-cover"
              />
            )}
            <article className={ARTICLE} dangerouslySetInnerHTML={{ __html: post.html }} />
            {!post.wpPostId && (
              <p className="text-[12px] text-muted-foreground">
                The body can&apos;t be edited here. Edit it in WordPress after posting, or reject with a note and it will be
                rewritten on the next run.
              </p>
            )}
          </section>

          {!locked && (anyOpen || (!live && post.status !== "PUBLISHING")) && (
            <div className="sticky bottom-0 -mx-4 space-y-3 border-t border-border/60 bg-background/95 px-4 py-3 backdrop-blur">
              {rejecting ? (
                <div className="space-y-2">
                  <Textarea rows={2} placeholder="What should change next time? (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
                  <div className="flex justify-end gap-2">
                    <Button variant="ghost" size="sm" onClick={() => setRejecting(false)}>
                      Cancel
                    </Button>
                    <Button variant="destructive" size="sm" disabled={busy} onClick={() => run(() => rejectBlogPost(id, note), () => "Rejected")}>
                      Reject post
                    </Button>
                  </div>
                </div>
              ) : (
                <>
                  {anyOpen && (
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
                      <span className="text-[12px] font-medium text-muted-foreground">Publish to:</span>
                      {open.wordpress && (
                        <label className="flex cursor-pointer items-center gap-1.5 text-[13px]">
                          <Checkbox checked={chosen.wordpress} onCheckedChange={(v) => setChosen((c) => ({ ...c, wordpress: v === true }))} />
                          Website
                        </label>
                      )}
                      {open.channels.map((ch) => (
                        <label key={ch} className="flex cursor-pointer items-center gap-1.5 text-[13px]">
                          <Checkbox checked={chosen.channels.includes(ch)} onCheckedChange={(v) => toggleChannel(ch, v === true)} />
                          {CHANNEL_LABELS[ch]}
                        </label>
                      ))}
                    </div>
                  )}
                  {socialWithoutLink && (
                    <p className="text-[11.5px] text-amber-700 dark:text-amber-300">
                      Without the website these posts go out with no link to the blog.
                    </p>
                  )}
                  <div className="flex flex-wrap items-center justify-end gap-2">
                    {dirty && (
                      <Button variant="outline" size="sm" disabled={busy} onClick={() => run(saveDraft, () => "Changes saved")}>
                        Save changes
                      </Button>
                    )}
                    {!live && (
                      <Button variant="outline" size="sm" className="gap-1" disabled={busy} onClick={() => setRejecting(true)}>
                        <X className="h-3.5 w-3.5" /> Reject
                      </Button>
                    )}
                    {anyOpen && (
                      <Button size="sm" className="gap-1" disabled={busy || chosenCount === 0} onClick={() => publish(chosen)}>
                        {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
                        Publish now{chosenCount > 0 ? ` (${chosenCount})` : ""}
                      </Button>
                    )}
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}
