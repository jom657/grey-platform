"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import type { SocialChannel } from "@prisma/client";
import {
  BookOpen,
  Check,
  Facebook,
  Globe,
  Instagram,
  Linkedin,
  Loader2,
  MapPin,
  Pin,
  Plus,
  Twitter,
  X as XIcon,
  Youtube,
  type LucideIcon,
} from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { publishBlogPostTo, unmarkSocialPostedAction } from "@/actions/blog";
import { uploadPostToYoutube } from "@/actions/blog-youtube";
import { sharePostReel } from "@/actions/blog-meta";
import { makePostQaVideo } from "@/actions/blog-qa-video";
import type { ClientPlacement, Destination, Placement, PlacementPart, PlacementState } from "@/lib/blog/placements";
import {
  ACTION_LABEL,
  CLIENT_ACTION_LABEL,
  clientActions,
  panelFocusFor,
  teamActions,
  type ClientAction,
  type PanelFocus,
  type PlacementAction,
} from "@/lib/blog/placement-actions";
import type { TrackerRow } from "@/lib/blog/tracker";
import { MarkPostedDialog } from "./MarkPostedDialog";

const ICON: Record<Destination, LucideIcon> = {
  WEBSITE: Globe,
  GOOGLE: MapPin,
  YOUTUBE: Youtube,
  FACEBOOK: Facebook,
  INSTAGRAM: Instagram,
  LINKEDIN: Linkedin,
  X: Twitter,
  PINTEREST: Pin,
  WORDPRESS_COM: Globe,
  BLOGGER: BookOpen,
  TUMBLR: BookOpen,
};

export const DESTINATION_LABEL: Record<Destination, string> = {
  WEBSITE: "Website",
  GOOGLE: "Google profile",
  YOUTUBE: "YouTube",
  FACEBOOK: "Facebook",
  INSTAGRAM: "Instagram",
  LINKEDIN: "LinkedIn",
  X: "X",
  PINTEREST: "Pinterest",
  WORDPRESS_COM: "WordPress.com",
  BLOGGER: "Blogger",
  TUMBLR: "Tumblr",
};

const STATE_LABEL: Record<PlacementState, string> = {
  NEEDS_APPROVAL: "Needs approval",
  GOING_OUT: "Going out",
  LIVE: "Live",
  FAILED: "Failed",
  REJECTED: "Rejected",
  MANUAL: "Post by hand",
  NOT_MADE: "No video yet",
};

const TONE: Record<PlacementState, string> = {
  NEEDS_APPROVAL: "bg-amber-500/12 text-amber-700 dark:text-amber-300 ring-1 ring-inset ring-amber-500/35",
  GOING_OUT: "bg-sky-500/12 text-sky-700 dark:text-sky-300 ring-1 ring-inset ring-sky-500/35",
  LIVE: "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 ring-1 ring-inset ring-emerald-500/35",
  FAILED: "bg-rose-500/12 text-rose-700 dark:text-rose-300 ring-1 ring-inset ring-rose-500/40",
  REJECTED: "bg-rose-500/8 text-rose-700/80 dark:text-rose-300/80 ring-1 ring-inset ring-rose-500/25",
  MANUAL: "text-muted-foreground border border-dashed border-border",
  NOT_MADE: "text-muted-foreground border border-dashed border-border",
};

const BADGE_TONE: Partial<Record<PlacementState, string>> = {
  NEEDS_APPROVAL: "bg-amber-500 text-white",
  GOING_OUT: "bg-sky-500",
  LIVE: "bg-emerald-500 text-white",
  FAILED: "bg-rose-500 text-white",
  REJECTED: "bg-rose-500/80 text-white",
  NOT_MADE: "bg-muted-foreground/70 text-white",
};

const KIND_LABEL: Record<PlacementPart["kind"], string> = { page: "Blog post", post: "Post", reel: "Reel", short: "Short", video: "Video" };

/** Small corner badge so the state reads without color too. */
function Badge({ state }: { state: PlacementState }) {
  const tone = BADGE_TONE[state];
  if (!tone) return null;
  return (
    <span
      aria-hidden
      className={`absolute -bottom-0.5 -right-0.5 grid h-3.5 w-3.5 place-items-center rounded-full text-[9px] font-bold leading-none ring-2 ring-background ${tone}`}
    >
      {state === "LIVE" ? (
        <Check className="h-2.5 w-2.5" strokeWidth={3} />
      ) : state === "REJECTED" ? (
        <XIcon className="h-2.5 w-2.5" strokeWidth={3} />
      ) : state === "NOT_MADE" ? (
        <Plus className="h-2.5 w-2.5" strokeWidth={3} />
      ) : state === "GOING_OUT" ? (
        <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-white" />
      ) : (
        "!"
      )}
    </span>
  );
}

function IconFace({ destination, state, count, busy }: { destination: Destination; state: PlacementState; count: number; busy?: boolean }) {
  const Icon = ICON[destination];
  return (
    <>
      {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Icon className="h-3.5 w-3.5" />}
      <Badge state={state} />
      {count > 1 && (
        <span className="absolute -top-1 -right-1.5 rounded-full bg-card px-1 text-[9px] font-semibold leading-[13px] text-muted-foreground ring-1 ring-border">
          {count}
        </span>
      )}
    </>
  );
}

const ICON_BTN =
  "relative grid h-7 w-7 shrink-0 place-items-center rounded-full transition-[transform,box-shadow] hover:scale-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

function stateChip(state: PlacementState) {
  return <span className={`rounded-full px-2 py-0.5 text-[10.5px] font-semibold ${TONE[state]}`}>{STATE_LABEL[state]}</span>;
}

function actionLabel(a: PlacementAction, part: PlacementPart): string {
  if (a === "share_video") return part.ref.type === "youtube" ? "Upload to YouTube" : "Share as Reel";
  return ACTION_LABEL[a];
}

const MENU_BTN =
  "flex w-full items-center rounded-md px-2 py-1.5 text-left text-[12.5px] hover:bg-muted focus-visible:bg-muted focus-visible:outline-none disabled:opacity-50";

type Result = { ok: true } | { ok: false; error: string };

/** One team icon with its action menu. */
function TeamIcon({
  row,
  placement,
  onOpen,
  onChanged,
}: {
  row: TrackerRow;
  placement: Placement;
  onOpen: (blogPostId: string, focus: PanelFocus) => void;
  onChanged: () => void;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, start] = useTransition();
  const [marking, setMarking] = useState<SocialChannel | null>(null);
  const postId = row.blogPostId!;
  const label = DESTINATION_LABEL[placement.destination];

  const run = (fn: () => Promise<Result>, success: string) =>
    start(async () => {
      setOpen(false);
      const r = await fn();
      if (r.ok) toast.success(success);
      else toast.error(r.error);
      onChanged();
    });

  const copy = async (text: string) => {
    setOpen(false);
    try {
      await navigator.clipboard.writeText(text);
      toast.success("Copied");
    } catch {
      toast.error("Couldn't copy. Select and copy it by hand.");
    }
  };

  const publish = async (targets: { wordpress: boolean; channels: SocialChannel[]; drive?: boolean }): Promise<Result> => {
    const r = await publishBlogPostTo(postId, targets);
    if (r.ok && r.status === "FAILED") return { ok: false, error: `${label} didn't go out. Open the icon to see why.` };
    return r.ok ? { ok: true } : r;
  };

  const send = (part: PlacementPart): Promise<Result> => {
    const ref = part.ref;
    // A client whose posts also go to Drive gets the folder with the website post (skipped if already saved).
    if (ref.type === "wordpress") return publish({ wordpress: true, channels: [], drive: row.driveDelivery });
    if (ref.type === "social") return publish({ wordpress: false, channels: [ref.channel] });
    if (ref.type === "youtube") return uploadPostToYoutube(postId);
    if (ref.type === "reel") return sharePostReel(postId, ref.channel);
    return Promise.resolve({ ok: false, error: "Nothing to send" });
  };

  const act = (a: PlacementAction, part: PlacementPart) => {
    const ref = part.ref;
    switch (a) {
      case "open_live":
        setOpen(false);
        if (part.url) window.open(part.url, "_blank", "noopener,noreferrer");
        return;
      case "copy_link":
        if (part.url) void copy(part.url);
        return;
      case "copy_text":
        if (ref.type === "social") void copy(row.manualTexts[ref.channel] ?? "");
        return;
      case "edit_on_wordpress":
        setOpen(false);
        if (row.wpEditUrl) window.open(row.wpEditUrl, "_blank", "noopener,noreferrer");
        return;
      case "open_video_editor":
        setOpen(false);
        if (row.videoProjectId) router.push(`/tools/video/${row.videoProjectId}`);
        return;
      case "approve_post":
      case "retry":
      case "share_video":
        return run(() => send(part), a === "retry" ? `${label}: sent again` : `${label}: on its way`);
      case "make_video":
        return start(async () => {
          setOpen(false);
          const r = await makePostQaVideo(postId);
          if (!r.ok) return void toast.error(r.error);
          router.push(`/tools/video/${r.projectId}`);
        });
      case "mark_posted":
        setOpen(false);
        if (ref.type === "social") setMarking(ref.channel);
        return;
      case "mark_not_posted":
        if (ref.type === "social") run(() => unmarkSocialPostedAction(postId, ref.channel), `${label}: link removed`);
        return;
      case "see_why":
        return; // the error is shown inline above the actions
      default:
        // review, edit_text, reject, edit_and_retry, view_progress, watch_video, see_reason, copy_youtube_description
        setOpen(false);
        onOpen(postId, panelFocusFor(ref));
    }
  };

  return (
    <>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            onClick={(e) => e.stopPropagation()}
            aria-label={`${label}: ${STATE_LABEL[placement.state].toLowerCase()}`}
            title={`${label}: ${STATE_LABEL[placement.state].toLowerCase()}`}
            className={`${ICON_BTN} ${TONE[placement.state]}`}
          >
            <IconFace destination={placement.destination} state={placement.state} count={placement.parts.length} busy={busy} />
          </button>
        </PopoverTrigger>
        <PopoverContent align="end" className="w-60 p-2" onClick={(e) => e.stopPropagation()}>
          <div className="flex items-center justify-between gap-2 px-2 pb-1.5">
            <p className="text-[13px] font-semibold">{label}</p>
            {placement.parts.length === 1 && stateChip(placement.state)}
          </div>
          <div className="space-y-2">
            {placement.parts.map((part, i) => {
              const actions = teamActions(part, { hasVideoProject: !!row.videoProjectId, canEditOnWordPress: !!row.wpEditUrl });
              return (
                <div key={i} className={i > 0 ? "border-t border-border/60 pt-2" : ""}>
                  {placement.parts.length > 1 && (
                    <div className="flex items-center justify-between gap-2 px-2 pb-1">
                      <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{KIND_LABEL[part.kind]}</p>
                      {stateChip(part.state)}
                    </div>
                  )}
                  {part.waitingForWebsite && (
                    <p className="mx-2 mb-1 text-[12px] leading-snug text-muted-foreground">Shares once the post is on the website.</p>
                  )}
                  {part.state === "FAILED" && part.error && (
                    <p className="mx-2 mb-1 rounded-md bg-rose-500/10 px-2 py-1.5 text-[12px] leading-snug text-rose-700 dark:text-rose-300">
                      {part.error}
                    </p>
                  )}
                  {actions.length === 0 ? (
                    <p className="px-2 py-1 text-[12px] text-muted-foreground">Nothing to do here.</p>
                  ) : (
                    actions
                      .filter((a) => a !== "see_why")
                      .map((a) => (
                        <button key={a} type="button" disabled={busy} className={MENU_BTN} onClick={() => act(a, part)}>
                          {actionLabel(a, part)}
                        </button>
                      ))
                  )}
                </div>
              );
            })}
          </div>
        </PopoverContent>
      </Popover>
      {marking && (
        // The dialog's overlay sits outside its content; stop clicks here so they don't reach the row (which opens the panel).
        <span onClick={(e) => e.stopPropagation()}>
        <MarkPostedDialog
          blogPostId={postId}
          channel={marking}
          open
          onOpenChange={(o) => !o && setMarking(null)}
          onDone={onChanged}
        />
        </span>
      )}
    </>
  );
}

/** Team: one colored icon per destination of a tracker row, each with its action menu. */
export function PlacementIcons({
  row,
  onOpen,
  onChanged,
  showNotMade = false,
  slots,
}: {
  row: TrackerRow;
  onOpen: (blogPostId: string, focus: PanelFocus) => void;
  onChanged: () => void;
  /** The grey "no video yet" icon reads as a real destination, so it's for the details view. */
  showNotMade?: boolean;
  /**
   * Fixed columns shared by every row in view: each destination keeps its slot and
   * an empty slot keeps its space, so the icons line up from row to row.
   */
  slots?: Destination[];
}) {
  const placements = showNotMade ? row.placements : row.placements.filter((p) => p.state !== "NOT_MADE");
  if (slots) {
    return (
      <div className="flex items-center gap-1.5">
        {slots.map((d) => {
          const p = row.blogPostId ? placements.find((x) => x.destination === d) : undefined;
          return p ? (
            <TeamIcon key={d} row={row} placement={p} onOpen={onOpen} onChanged={onChanged} />
          ) : (
            <span key={d} aria-hidden className="h-7 w-7 shrink-0" />
          );
        })}
      </div>
    );
  }
  if (!row.blogPostId || placements.length === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {placements.map((p) => (
        <TeamIcon key={p.destination} row={row} placement={p} onOpen={onOpen} onChanged={onChanged} />
      ))}
    </div>
  );
}

const CLIENT_STATE_LABEL: Record<ClientPlacement["state"], string> = {
  NEEDS_APPROVAL: "Waiting for your approval",
  GOING_OUT: "Going out",
  LIVE: "Live",
};

/** Clients: same icons, a short menu (open the live post, or review / approve a shared draft). */
export function ClientPlacementIcons({
  placements,
  inClientReview,
  onReview,
  onApprove,
  onRequestChanges,
}: {
  placements: ClientPlacement[];
  inClientReview: boolean;
  onReview: () => void;
  onApprove: () => void;
  onRequestChanges: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {placements.map((p) => (
        <ClientIcon key={p.destination} placement={p} inClientReview={inClientReview} handlers={{ onReview, onApprove, onRequestChanges }} />
      ))}
    </div>
  );
}

function ClientIcon({
  placement,
  inClientReview,
  handlers,
}: {
  placement: ClientPlacement;
  inClientReview: boolean;
  handlers: { onReview: () => void; onApprove: () => void; onRequestChanges: () => void };
}) {
  const [open, setOpen] = useState(false);
  const label = DESTINATION_LABEL[placement.destination];
  const title = `${label}: ${CLIENT_STATE_LABEL[placement.state].toLowerCase()}`;
  const items = placement.parts.flatMap((part) => clientActions(part, { inClientReview }).map((a) => ({ a, part })));
  const face = <IconFace destination={placement.destination} state={placement.state} count={placement.parts.length} />;

  if (items.length === 0)
    return (
      <span role="img" aria-label={title} title={title} className={`${ICON_BTN} hover:scale-100 ${TONE[placement.state]}`}>
        {face}
      </span>
    );

  // One live link and nothing else: open it directly.
  const dedup = items.filter((x, i) => items.findIndex((y) => y.a === x.a && (x.a !== "open_live" || y.part.url === x.part.url)) === i);
  const run = (a: ClientAction, url: string | null) => {
    setOpen(false);
    if (a === "open_live" && url) window.open(url, "_blank", "noopener,noreferrer");
    if (a === "review") handlers.onReview();
    if (a === "approve") handlers.onApprove();
    if (a === "request_changes") handlers.onRequestChanges();
  };
  if (dedup.length === 1 && dedup[0].a === "open_live")
    return (
      <a
        href={dedup[0].part.url!}
        target="_blank"
        rel="noopener noreferrer"
        aria-label={`${label}: open the live post`}
        title={`${label}: open the live post`}
        className={`${ICON_BTN} ${TONE[placement.state]}`}
      >
        {face}
      </a>
    );

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" aria-label={title} title={title} className={`${ICON_BTN} ${TONE[placement.state]}`}>
          {face}
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-56 p-2">
        <p className="px-2 pb-1.5 text-[13px] font-semibold">{label}</p>
        {dedup.map(({ a, part }, i) => (
          <button key={`${a}-${i}`} type="button" className={MENU_BTN} onClick={() => run(a, part.url)}>
            {a === "open_live" && placement.parts.length > 1 ? `Open ${KIND_LABEL[part.kind].toLowerCase()}` : CLIENT_ACTION_LABEL[a]}
          </button>
        ))}
      </PopoverContent>
    </Popover>
  );
}
