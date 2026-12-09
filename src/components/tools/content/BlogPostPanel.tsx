"use client";

import { useCallback, useEffect, useState, useTransition } from "react";
import { toast } from "sonner";
import type { SocialChannel } from "@prisma/client";
import {
  Loader2,
  ExternalLink,
  Copy,
  Send,
  X,
  AlertTriangle,
  CircleAlert,
  Globe,
  FileText,
  Share2,
  ImageOff,
  UserCheck,
  Download,
  NotebookPen,
  ChevronDown,
} from "lucide-react";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from "@/components/ui/sheet";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import type { BlogPostActions, BlogPostView, ContentHost } from "./content-actions";
import { BLOG_LIMITS, CHANNEL_LABELS, CHANNEL_LIMITS, CONNECTED_CHANNELS } from "@/lib/blog/constants";
import { ARTICLE, Chip, POST_STATUS, SOCIAL_STATUS, driveThumb, postStatusLabel } from "./shared";
import { BlogVideoCard } from "./BlogVideoCard";
import type { PanelFocus } from "@/lib/blog/placement-actions";
import { DesignedPreview } from "./DesignedPreview";
import { BlogDriveRow } from "./BlogDriveRow";

type Post = BlogPostView;
type Targets = { wordpress: boolean; channels: SocialChannel[]; drive: boolean };
type Tab = "blog" | "social";


function Counter({ n, max, min }: { n: number; max: number; min?: number }) {
  const bad = n > max || (min !== undefined && n < min);
  return (
    <span className={`tabular-nums text-[11px] ${bad ? "text-rose-600 dark:text-rose-400" : "text-muted-foreground"}`}>
      {n}/{max}
    </span>
  );
}

function TabButton({
  active,
  onClick,
  icon: Icon,
  label,
  meta,
}: {
  active: boolean;
  onClick: () => void;
  icon: typeof FileText;
  label: string;
  meta: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`-mb-px inline-flex items-center gap-1.5 border-b-2 px-1 pb-2.5 text-[13px] font-medium transition-colors ${
        active ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground"
      }`}
    >
      <Icon className="h-4 w-4" />
      {label}
      <span className="text-[11.5px] font-normal text-muted-foreground">{meta}</span>
    </button>
  );
}

/** What can still be published: WordPress (if set up and not live), Drive (when on and not saved yet) + connected channels not yet posted. */
function openTargets(p: Post): Targets {
  return {
    wordpress: p.wordpressConfigured && !p.wpPostId,
    drive: p.driveDelivery && !p.driveDeliveredAt,
    channels: p.socialPosts
      .filter((s) => CONNECTED_CHANNELS.includes(s.channel) && (s.status === "PENDING" || s.status === "FAILED"))
      .map((s) => s.channel),
  };
}

export function BlogPostPanel({
  id,
  onOpenChange,
  onChanged,
  onOpenSettings,
  focus,
  actions,
  host = "team",
  readOnly = false,
}: {
  id: string;
  /** The team's actions on Tools → Content, the portal's on the agency Content page. */
  actions: BlogPostActions;
  /** "portal" hides team-only parts: reviewer notes, the video card, Drive retry, downloads and Share with client. */
  host?: ContentHost;
  /** A read-only viewer (a team MEMBER in the portal): no edits or buttons. */
  readOnly?: boolean;
  /** Opens on this part: the Social tab, or the Video card / Publish to checklist on the Blog tab. */
  focus?: PanelFocus;
  onOpenChange: (o: boolean) => void;
  onChanged: () => void;
  /** Opens this client's Blog settings (admins / managers on Tools → Content only). */
  onOpenSettings?: (clientAccountId: string) => void;
}) {
  const [post, setPost] = useState<Post | null>(null);
  const [draft, setDraft] = useState<{ title: string; meta: string; social: Partial<Record<SocialChannel, string>> }>({
    title: "",
    meta: "",
    social: {},
  });
  const [chosen, setChosen] = useState<Targets>({ wordpress: false, channels: [], drive: false });
  const [tab, setTab] = useState<Tab>(focus === "social" ? "social" : "blog");
  const [rejecting, setRejecting] = useState(false);
  const [note, setNote] = useState("");
  const [busy, startBusy] = useTransition();

  const team = host === "team";
  const apply = useCallback((p: Post | null) => {
    if (!p) return;
    setPost(p);
    setDraft({
      title: p.title,
      meta: p.metaDescription,
      social: Object.fromEntries(p.socialPosts.map((s) => [s.channel, s.text])),
    });
    setChosen(openTargets(p));
  }, []);
  const load = actions.load;
  const reload = useCallback(async () => apply(await load(id)), [apply, load, id]);

  useEffect(() => {
    load(id).then(apply);
  }, [id, apply, load]);

  const loaded = !!post;
  useEffect(() => {
    if (!loaded || (focus !== "video" && focus !== "publish")) return;
    const target = focus === "video" ? "blog-video-card" : "blog-publish-to";
    const t = setTimeout(() => document.getElementById(target)?.scrollIntoView({ behavior: "smooth", block: "start" }), 150);
    return () => clearTimeout(t);
  }, [loaded, focus]);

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

  const locked = readOnly || post.status === "PUBLISHING" || post.status === "REJECTED";
  // Social is paused: only older posts that already have social rows show the tab.
  const hasSocial = post.socialPosts.length > 0;
  const view: Tab = hasSocial ? tab : "blog";
  const metaEditable = !locked && !post.wpPostId;
  const socialEditable = (st: string) => !locked && st !== "PUBLISHED";
  const open = openTargets(post);
  const anyOpen = open.wordpress || open.drive || open.channels.length > 0;
  const live = !!post.wpPostId || !!post.driveDeliveredAt || post.socialPosts.some((s) => s.status === "PUBLISHED");
  const dirty =
    draft.title !== post.title ||
    draft.meta !== post.metaDescription ||
    post.socialPosts.some((s) => draft.social[s.channel] !== s.text);
  const chosenCount = (chosen.wordpress ? 1 : 0) + (chosen.drive ? 1 : 0) + chosen.channels.length;
  const socialWithoutLink = !post.wpUrl && !chosen.wordpress && chosen.channels.length > 0;
  const showFooter = !locked && (anyOpen || !live || dirty);
  const canShare = !!actions.share && team && !live && (post.status === "PENDING_APPROVAL" || post.status === "CHANGES_REQUESTED");
  const when = (d: Date | null) => (d ? new Date(d).toLocaleDateString(undefined, { month: "short", day: "numeric" }) : "");
  const clientLine =
    post.status === "CLIENT_REVIEW"
      ? `Shared with the client ${when(post.sharedWithClientAt)}, waiting for their approval`
      : post.status === "APPROVED"
        ? `Client approved ${when(post.clientDecisionAt)}. Ready to publish`
        : post.status === "CHANGES_REQUESTED"
          ? `Client asked for changes ${when(post.clientDecisionAt)}: ${post.clientFeedback ?? ""}`
          : null;

  const saveDraft = async () => {
    const patch: Parameters<BlogPostActions["save"]>[1] = {
      social: Object.fromEntries(
        post.socialPosts
          .filter((s) => s.status !== "PUBLISHED" && draft.social[s.channel] !== s.text)
          .map((s) => [s.channel, draft.social[s.channel] ?? ""])
      ),
    };
    if (metaEditable && draft.title !== post.title) patch.title = draft.title;
    if (metaEditable && draft.meta !== post.metaDescription) patch.metaDescription = draft.meta;
    return actions.save(id, patch);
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
        return actions.publish(id, targets);
      },
      (status) => (status === "FAILED" ? "Publishing failed" : status === "PARTIAL" ? "Published, but something failed" : "Published")
    );

  const toggleChannel = (ch: SocialChannel, on: boolean) =>
    setChosen((c) => ({ ...c, channels: on ? [...c.channels, ch] : c.channels.filter((x) => x !== ch) }));

  const copy = async (text: string) => {
    await navigator.clipboard.writeText(post.wpUrl ? `${text}\n\n${post.wpUrl}` : text);
    toast.success(post.wpUrl ? "Copied with the blog link" : "Copied");
  };

  // Website status, shown on the Blog tab card and as the tab's pill.
  const wp = post.wpPostId
    ? { label: "Posted", cls: SOCIAL_STATUS.PUBLISHED.cls }
    : post.error
      ? { label: "Failed", cls: SOCIAL_STATUS.FAILED.cls }
      : !post.wordpressConfigured
        ? { label: "Not set up", cls: SOCIAL_STATUS.SKIPPED.cls }
        : { label: "Not posted", cls: SOCIAL_STATUS.PENDING.cls };
  const socialPosted = post.socialPosts.filter((s) => s.status === "PUBLISHED").length;

  return (
    <Sheet open onOpenChange={onOpenChange}>
      <SheetContent className="w-full sm:max-w-[760px] gap-0 p-0">
        {/* Header: what this is + anything that needs attention */}
        <SheetHeader className="shrink-0 space-y-1 border-b border-border/60 px-5 pt-5 pb-0">
          <SheetTitle className="pr-8 text-[17px] leading-snug">{draft.title || post.title}</SheetTitle>
          <SheetDescription className="flex flex-wrap items-center gap-2 text-[12.5px]">
            <span>{post.clientAccount.businessName}</span>
            <Chip className={POST_STATUS[post.status].cls}>{postStatusLabel(post.status, post.manual)}</Chip>
            {post.autoPublished && <span>auto-published</span>}
            {post.wpUrl && (
              <a href={post.wpUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-primary hover:underline">
                View on website <ExternalLink className="h-3 w-3" />
              </a>
            )}
            {team && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  className="ml-auto inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[12px] font-medium text-muted-foreground hover:bg-muted/60 hover:text-foreground"
                >
                  <Download className="h-3.5 w-3.5" /> Download
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-52">
                {(
                  [
                    ["docx", "Word (.docx)", "Article + SEO block, no notes"],
                    ["md", "Markdown (.md)", "SEO block, reviewer notes, article"],
                    ["html", "HTML (.html)", "The exact WordPress body"],
                  ] as const
                ).map(([fmt, label, hint]) => (
                  <DropdownMenuItem key={fmt} asChild>
                    <a href={`/api/blog/posts/${id}/download?format=${fmt}`} download className="flex flex-col items-start gap-0">
                      <span className="text-[13px]">{label}</span>
                      <span className="text-[11px] text-muted-foreground">{hint}</span>
                    </a>
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
            )}
          </SheetDescription>
          {(post.error || post.warning || post.note || clientLine) && (
            <div className="space-y-1 pt-2 text-[12px]">
              {clientLine && (
                <p
                  className={`flex items-start gap-1.5 ${
                    post.status === "CHANGES_REQUESTED"
                      ? "text-rose-700 dark:text-rose-300"
                      : post.status === "APPROVED"
                        ? "text-emerald-700 dark:text-emerald-300"
                        : "text-sky-700 dark:text-sky-300"
                  }`}
                >
                  <UserCheck className="mt-0.5 h-3.5 w-3.5 shrink-0" /> {clientLine}
                </p>
              )}
              {post.error && (
                <p className="flex items-start gap-1.5 text-rose-700 dark:text-rose-300">
                  <CircleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" /> Website: {post.error}
                </p>
              )}
              {post.warning && (
                <p className="flex items-start gap-1.5 text-amber-700 dark:text-amber-300">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" /> {post.warning}
                </p>
              )}
              {post.note && <p className="text-muted-foreground">Note: {post.note}</p>}
            </div>
          )}
          {hasSocial && (
            <div className="flex gap-5 pt-3">
              <TabButton active={view === "blog"} onClick={() => setTab("blog")} icon={FileText} label="Blog post" meta={wp.label} />
              <TabButton
                active={view === "social"}
                onClick={() => setTab("social")}
                icon={Share2}
                label="Social posts"
                meta={`${socialPosted}/${post.socialPosts.length} posted`}
              />
            </div>
          )}
        </SheetHeader>

        {/* Body: one tab at a time */}
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5">
          {view === "blog" ? (
            <div className="space-y-5">
              <div className="flex flex-wrap items-center gap-2 rounded-xl border border-border/60 px-3 py-2.5">
                <Globe className="h-4 w-4 text-muted-foreground" />
                <span className="text-[13px] font-semibold">Website</span>
                <Chip className={wp.cls}>{wp.label}</Chip>
                {!post.wordpressConfigured && !post.wpPostId && (
                  <span className="text-[12px] text-muted-foreground">Add WordPress in Blog settings to publish the article.</span>
                )}
                {open.wordpress && !locked && (
                  <Button
                    size="sm"
                    variant="outline"
                    className="ml-auto h-7 gap-1"
                    disabled={busy}
                    onClick={() => publish({ wordpress: true, channels: [], drive: open.drive })}
                  >
                    <Send className="h-3.5 w-3.5" /> {post.error ? "Retry" : "Post now"}
                  </Button>
                )}
              </div>

              {team && (
              <BlogDriveRow
                postId={post.id}
                on={post.driveDelivery}
                folderId={post.driveFolderId}
                deliveredAt={post.driveDeliveredAt}
                error={post.driveError}
                onChanged={() => {
                  void reload();
                  onChanged();
                }}
              />
              )}

              {post.imageDriveFileId ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={post.featuredSrc ?? driveThumb(post.imageDriveFileId)}
                  alt={post.title}
                  className="aspect-video w-full rounded-xl border border-border/60 object-cover"
                />
              ) : (
                <div className="flex aspect-[3/1] w-full items-center justify-center gap-2 rounded-xl border border-dashed border-border/60 text-[12px] text-muted-foreground">
                  <ImageOff className="h-4 w-4" /> No featured image
                </div>
              )}

              <div className="space-y-3">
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
                    <Label htmlFor="bp-meta">
                      Meta description <span className="font-normal text-muted-foreground">(shown in Google results)</span>
                    </Label>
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
                <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[12px]">
                  <dt className="text-muted-foreground">Keyword</dt>
                  <dd className="font-medium">{post.keyword}</dd>
                  <dt className="text-muted-foreground">Address</dt>
                  <dd className="font-mono text-[11.5px]">/{post.slug}</dd>
                  <dt className="text-muted-foreground">Topic</dt>
                  <dd>
                    {post.topic} <span className="text-muted-foreground">({post.topicSource === "QUEUED" ? "from your queue" : "picked by the agent"})</span>
                  </dd>
                </dl>
              </div>

              {team && post.reviewNotes && (
                <details className="group rounded-xl border border-amber-500/25 bg-amber-500/[0.06] px-3.5 py-2.5">
                  <summary className="flex cursor-pointer list-none items-center gap-2 text-[12.5px] font-semibold text-amber-700 dark:text-amber-300">
                    <NotebookPen className="h-3.5 w-3.5" /> Notes for the reviewer
                    <span className="font-normal text-muted-foreground">(not published)</span>
                    <ChevronDown className="ml-auto h-3.5 w-3.5 transition-transform group-open:rotate-180" />
                  </summary>
                  <p className="mt-2 whitespace-pre-wrap text-[12.5px] leading-relaxed text-foreground/85">{post.reviewNotes}</p>
                </details>
              )}

              {team && (
              <div id="blog-video-card" className="scroll-mt-4">
              <BlogVideoCard
                postId={post.id}
                postOnWordPress={!!post.wpPostId}
                disabled={post.status === "REJECTED"}
                onOpenSettings={onOpenSettings ? () => onOpenSettings(post.clientAccountId) : undefined}
              />
              </div>
              )}

              <div className="space-y-2 border-t border-border/60 pt-4">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                  Article
                  {post.mediaCount > 0 && (
                    <span className="ml-1.5 font-normal normal-case tracking-normal">
                      · {post.mediaCount} {post.mediaCount === 1 ? "image or video" : "images and videos"} in the body
                    </span>
                  )}
                </p>
                {post.designWarning && (
                  <p className="flex items-start gap-1.5 text-[12px] text-amber-700 dark:text-amber-300">
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    {post.designWarning}
                  </p>
                )}
                {post.designed ? (
                  // The agency blog template, as the client's site will show it (it's built for a white page).
                  <DesignedPreview html={post.previewHtml} />
                ) : (
                  <article className={ARTICLE} dangerouslySetInnerHTML={{ __html: post.previewHtml }} />
                )}
                {!post.wpPostId && (
                  <p className="pt-2 text-[12px] text-muted-foreground">
                    The article can&apos;t be edited here. Edit it in WordPress after posting, or reject with a note and it will be
                    rewritten.
                  </p>
                )}
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              {!post.wpUrl && (
                <p className="text-[12px] text-muted-foreground">
                  These posts link to the blog once it&apos;s on the website. Posted before that, they go out without a link.
                </p>
              )}
              {post.socialPosts.map((s) => {
                const st = SOCIAL_STATUS[s.status];
                const text = draft.social[s.channel] ?? s.text;
                // A Manual row means the client hadn't connected the channel when the post was written.
                const connected = CONNECTED_CHANNELS.includes(s.channel) && s.status !== "MANUAL";
                const canPost = connected && !locked && (s.status === "PENDING" || s.status === "FAILED");
                return (
                  <div key={s.id} className="space-y-2 rounded-xl border border-border/60 p-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[13px] font-semibold">{CHANNEL_LABELS[s.channel]}</span>
                      <Chip className={st.cls}>{connected ? st.label : "Copy and post yourself"}</Chip>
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
                            onClick={() => publish({ wordpress: false, channels: [s.channel], drive: false })}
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
                        rows={s.channel === "X" ? 2 : 5}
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
            </div>
          )}
        </div>

        {/* Publish bar: always visible, same on both tabs */}
        {showFooter && (
          <div className="shrink-0 space-y-2.5 border-t border-border/60 bg-card/60 px-5 py-3">
            {rejecting ? (
              <div className="space-y-2">
                <Textarea rows={2} placeholder="What should change next time? (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
                <div className="flex justify-end gap-2">
                  <Button variant="ghost" size="sm" onClick={() => setRejecting(false)}>
                    Cancel
                  </Button>
                  <Button variant="destructive" size="sm" disabled={busy} onClick={() => run(() => actions.reject(id, note), () => "Rejected")}>
                    Reject post
                  </Button>
                </div>
              </div>
            ) : (
              <>
                {anyOpen && (
                  <div id="blog-publish-to" className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
                    <span className="text-[12px] font-medium text-muted-foreground">Publish to</span>
                    {open.wordpress && (
                      <label className="flex cursor-pointer items-center gap-1.5 text-[13px]">
                        <Checkbox checked={chosen.wordpress} onCheckedChange={(v) => setChosen((c) => ({ ...c, wordpress: v === true }))} />
                        Website
                      </label>
                    )}
                    {open.drive && (
                      <label className="flex cursor-pointer items-center gap-1.5 text-[13px]">
                        <Checkbox checked={chosen.drive} onCheckedChange={(v) => setChosen((c) => ({ ...c, drive: v === true }))} />
                        Drive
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
                  <p className="text-[11.5px] text-amber-700 dark:text-amber-300">No website selected, so these posts go out without a link to the blog.</p>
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
                  {canShare && (
                    <Button
                      variant="outline"
                      size="sm"
                      className="gap-1"
                      disabled={busy || dirty}
                      title={dirty ? "Save your changes first" : "Show this draft to the client in their project's Content tab"}
                      onClick={() => actions.share && run(() => actions.share!(id), () => "Shared with the client")}
                    >
                      <UserCheck className="h-3.5 w-3.5" />
                      {post.status === "CHANGES_REQUESTED" ? "Share again" : "Share with client"}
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
      </SheetContent>
    </Sheet>
  );
}
