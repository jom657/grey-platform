// Tools -> Content: what each row says and its one button. Pure and client-safe.
// The table in docs/superpowers/specs/2026-11-05-content-simple-workflow-design.md
// is the source of these words.
import type { BlogContentRunKind } from "@prisma/client";
import type { TrackerRow } from "./tracker";
import type { ClientReadiness } from "./content-runs";
import { DESTINATION_ORDER, type Destination, type Placement, type PlacementPart } from "./placements";
import type { ResearchRow } from "./research/score";
import { panelFocusFor, type PanelFocus } from "./placement-actions";

export type ContentFilter = "NEEDS_YOU" | "IDEAS" | "IN_PROGRESS" | "PUBLISHED" | "VIDEOS" | "REJECTED";

export type ContentAction =
  | { kind: "WRITE"; topicId: string }
  | { kind: "RETRY"; runId: string }
  | { kind: "CHOOSE"; researchId: string }
  | { kind: "SETUP"; clientAccountId: string }
  | { kind: "PUBLISHING_SETUP"; clientAccountId: string }
  | { kind: "PANEL"; blogPostId: string; focus?: PanelFocus }
  | { kind: "MAKE_VIDEO"; blogPostId: string }
  /** The Post video dialog: versions, where to post, one button. */
  | { kind: "VIDEO"; blogPostId: string }
  | { kind: "LINK"; url: string };

/**
 * The video icon's badge on every post row: MAKING (spinner), REVIEW (a version to
 * check), READY (not posted anywhere yet), WAITING (ticked, posts when the final or
 * the live post is there), POSTING, POSTED, FAILED, IDLE (nothing to do).
 */
export type VideoBadge = "MAKING" | "REVIEW" | "READY" | "WAITING" | "POSTING" | "POSTED" | "FAILED" | "IDLE";

/** The row as the Videos filter shows it: the video's status and next step, not the post's. */
export type VideoRowFields = {
  statusLine: string;
  tone: "default" | "warning" | "danger" | "success";
  label: string;
  primary: boolean;
  action: ContentAction;
  badge: VideoBadge;
  /** The icon's hover text: the status, plus where it will post when it's waiting. */
  hover: string;
};

export type ContentRowView = {
  key: string;
  clientAccountId: string;
  clientName: string;
  title: string;
  statusLine: string;
  tone: "default" | "warning" | "danger" | "success";
  label: string | null;
  primary: boolean;
  action: ContentAction | null;
  filters: ContentFilter[];
  dismissRunId: string | null;
  removableTopicId: string | null;
  /** Placement icons and the details facts; null for rows that aren't a topic or post. */
  tracker: TrackerRow | null;
  /** Set once the post has a video in any state; puts the row in the Videos filter. */
  video: VideoRowFields | null;
  /** The post can start a Q&A video from the list. */
  canMakeVideo: boolean;
};

export type ContentRunView = {
  id: string;
  clientAccountId: string;
  clientName: string;
  kind: BlogContentRunKind;
  topicId: string | null;
  label: string;
  status: "RUNNING" | "FAILED";
  message: string | null;
};
export type KeywordListView = { id: string; clientAccountId: string; clientName: string; ideas: number };
export type RejectedPostView = { id: string; clientAccountId: string; clientName: string; title: string; note: string | null; createdAt: Date };

export type ContentData = {
  rows: TrackerRow[];
  runs: ContentRunView[];
  keywordLists: KeywordListView[];
  rejected: RejectedPostView[];
  readiness: Record<string, ClientReadiness>;
  busyClientIds: string[];
};

const DESTINATION_NAME: Record<Destination, string> = {
  WEBSITE: "website",
  GOOGLE: "Google",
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

const WRITING = "Writing now. You can leave this page";
const RESEARCHING = "Looking for ideas";
const PUBLISHING = "Publishing now";
const MAKING_VIDEO = "Making the video";
const MAKING_FINAL = "Making the final version";
const SHARING = "Sharing now";

/** The row is being worked on right now (shows a spinner). */
export const isWorkingLine = (line: string) =>
  [WRITING, RESEARCHING, PUBLISHING, MAKING_VIDEO, MAKING_FINAL, SHARING].includes(line);

const names = (list: string[]) =>
  list.length <= 1 ? (list[0] ?? "") : `${list.slice(0, -1).join(", ")} and ${list[list.length - 1]}`;

const destinationsWhere = (placements: Placement[], match: (x: PlacementPart) => boolean) =>
  placements.filter((p) => p.parts.some(match)).map((p) => DESTINATION_NAME[p.destination]);

type Fields = Pick<ContentRowView, "statusLine"> & Partial<Pick<ContentRowView, "tone" | "label" | "primary" | "action" | "filters" | "dismissRunId" | "removableTopicId">>;

function base(r: { key: string; clientAccountId: string; clientName: string; title: string; tracker: TrackerRow | null }, f: Fields): ContentRowView {
  return { tone: "default", label: null, primary: false, action: null, filters: [], dismissRunId: null, removableTopicId: null, video: null, canMakeVideo: false, ...r, ...f };
}

const fromTracker = (t: TrackerRow, f: Fields) =>
  base({ key: t.key, clientAccountId: t.clientAccountId, clientName: t.clientName, title: t.title, tracker: t }, f);

function ideaLine(t: TrackerRow): string {
  if (t.topicSource !== "RESEARCH") return "Added by your team";
  if (t.serpScore == null) return "Not scored yet";
  return t.serpScore >= 60 ? "Good chance to rank" : "Harder to rank";
}

function ideaRow(t: TrackerRow, run: ContentRunView | undefined, d: ContentData): ContentRowView {
  const removableTopicId = t.removableTopicId;
  if (run?.status === "RUNNING") return fromTracker(t, { statusLine: WRITING, filters: ["IN_PROGRESS"] });
  if (run?.status === "FAILED")
    return fromTracker(t, {
      statusLine: run.message ?? "This run didn't finish",
      tone: "danger",
      label: "Try again",
      action: { kind: "RETRY", runId: run.id },
      filters: ["NEEDS_YOU"],
      dismissRunId: run.id,
      removableTopicId,
    });
  const filters: ContentFilter[] = ["IDEAS"];
  const ready = d.readiness[t.clientAccountId];
  if (ready?.cancelled) return fromTracker(t, { statusLine: "This client is cancelled", filters, removableTopicId });
  if (ready?.missing.length)
    return fromTracker(t, {
      statusLine: "Needs setup first",
      tone: "warning",
      label: "Finish setup",
      action: { kind: "SETUP", clientAccountId: t.clientAccountId },
      filters,
      removableTopicId,
    });
  if (d.busyClientIds.includes(t.clientAccountId))
    return fromTracker(t, { statusLine: "Waiting for the current post to finish", filters, removableTopicId });
  const line = ideaLine(t);
  return fromTracker(t, {
    statusLine: line,
    tone: line === "Good chance to rank" ? "success" : line === "Harder to rank" ? "warning" : "default",
    label: "Write this post",
    primary: true,
    action: { kind: "WRITE", topicId: removableTopicId! },
    filters,
    removableTopicId,
  });
}

const hasNowhereToGo = (t: TrackerRow) =>
  !t.placements.some((p) => p.parts.some((x) => x.ref.type === "wordpress" || x.ref.type === "social"));

function postRow(t: TrackerRow): ContentRowView {
  const id = t.blogPostId!;
  const panel = (focus?: PanelFocus): ContentAction => ({ kind: "PANEL", blogPostId: id, focus });
  const isLive = t.status === "PUBLISHED";
  const alsoLive: ContentFilter[] = isLive ? ["NEEDS_YOU", "PUBLISHED"] : ["NEEDS_YOU"];
  const parts = t.placements.flatMap((p) => p.parts);

  if (t.postStatus === "PUBLISHING") return fromTracker(t, { statusLine: PUBLISHING, filters: ["IN_PROGRESS"] });

  const failed = parts.find((x) => x.state === "FAILED");
  if (failed || t.postStatus === "FAILED") {
    const where = destinationsWhere(t.placements, (x) => x.state === "FAILED");
    return fromTracker(t, {
      statusLine: where.length ? `Couldn't post to ${names(where)}` : "Couldn't publish this post",
      tone: "danger",
      label: "Fix it",
      action: panel(failed ? panelFocusFor(failed.ref) : undefined),
      filters: alsoLive,
    });
  }
  if (t.postStatus === "CHANGES_REQUESTED")
    return fromTracker(t, { statusLine: "The client asked for changes", label: "See changes", action: panel(), filters: ["NEEDS_YOU"] });
  if (t.postStatus === "CLIENT_REVIEW")
    return fromTracker(t, { statusLine: "Waiting for the client to approve", label: "View draft", action: panel(), filters: ["IN_PROGRESS"] });
  if (t.postStatus === "APPROVED")
    return fromTracker(t, { statusLine: "The client approved it", label: "Publish", primary: true, action: panel("publish"), filters: ["NEEDS_YOU"] });
  if (t.postStatus === "PENDING_APPROVAL") {
    if (hasNowhereToGo(t))
      return fromTracker(t, {
        statusLine: "Nowhere to publish the post yet",
        tone: "warning",
        label: "Set up publishing",
        action: { kind: "PUBLISHING_SETUP", clientAccountId: t.clientAccountId },
        filters: ["NEEDS_YOU"],
      });
    return fromTracker(t, { statusLine: "Draft ready for you to read", label: "Review draft", primary: true, action: panel(), filters: ["NEEDS_YOU"] });
  }
  const videoReady = parts.some((x) => (x.ref.type === "youtube" || x.ref.type === "reel") && x.state === "NEEDS_APPROVAL" && !x.waitingForWebsite);
  if (videoReady)
    return fromTracker(t, { statusLine: "Video ready to post", label: "Post video", action: { kind: "VIDEO", blogPostId: id }, filters: alsoLive });

  const live = destinationsWhere(t.placements, (x) => x.state === "LIVE");
  return fromTracker(t, {
    statusLine: live.length ? `Published on ${names(live)}` : "Published",
    tone: "success",
    label: "Open post",
    action: t.liveUrl ? { kind: "LINK", url: t.liveUrl } : panel(),
    filters: ["PUBLISHED"],
  });
}

const isVideoPart = (x: PlacementPart) => x.ref.type === "youtube" || x.ref.type === "reel";

/** Where a post's video stands and its next step; null when the post has no video yet. */
function videoFields(t: TrackerRow): VideoRowFields | null {
  const v = t.video;
  if (!v || (!v.status && !v.projectStatus)) return null;
  const id = t.blogPostId!;
  const open: ContentAction = { kind: "VIDEO", blogPostId: id };
  const waiting = names((v.waiting ?? []).filter((c): c is Destination => c in DESTINATION_NAME).map((c) => DESTINATION_NAME[c]));
  const fields = (statusLine: string, badge: VideoBadge, over: Partial<VideoRowFields> = {}): VideoRowFields => ({
    statusLine,
    tone: "default",
    label: "Open video",
    primary: false,
    action: open,
    badge,
    hover: statusLine,
    ...over,
  });

  if (v.pendingFinal) return fields(MAKING_FINAL, "MAKING", waiting ? { hover: `${MAKING_FINAL}. Then it posts to ${waiting}` } : {});
  if (v.projectStatus === "RUNNING" || v.status === "RENDERING") return fields(MAKING_VIDEO, "MAKING");

  if (v.status === "READY") {
    const parts = t.placements.flatMap((p) => p.parts).filter(isVideoPart);
    const where = (match: (x: PlacementPart) => boolean) => names(destinationsWhere(t.placements, (x) => isVideoPart(x) && match(x)));
    const needsSharing = (x: PlacementPart) => x.state === "NEEDS_APPROVAL" && !x.waitingForWebsite;
    if (parts.some((x) => x.state === "FAILED"))
      return fields(`Couldn't post to ${where((x) => x.state === "FAILED")}`, "FAILED", { tone: "danger", label: "Fix it" });
    if (parts.some((x) => x.state === "GOING_OUT")) return fields(SHARING, "POSTING");
    if (waiting && parts.some((x) => x.waitingForWebsite))
      return fields(`Posts to ${waiting} once the post is live`, "WAITING");
    if (parts.some(needsSharing)) return fields(`Ready to post on ${where(needsSharing)}`, "READY", { label: "Post video", primary: true });
    if (parts.some((x) => x.waitingForWebsite)) return fields("Ready. It can be posted once the post is live", "READY", { label: "Post video" });
    if (parts.some((x) => x.state === "LIVE")) return fields(`Posted on ${where((x) => x.state === "LIVE")}`, "POSTED", { tone: "success" });
    return fields("Ready. Nothing connected to post it to", "READY", { label: "Post video" });
  }

  if (v.versions > 0)
    return v.onWordPress
      ? fields("Not in the post: it went live first", "IDLE")
      : v.status === "FAILED"
        ? fields("The final version couldn't be made", "FAILED", { tone: "danger" })
        : fields("New version to check", "REVIEW", { label: "Check and post", primary: true });
  if (v.status === "FAILED" || v.projectStatus === "FAILED") {
    const canRetry = !v.projectStatus && !v.onWordPress;
    return fields("The video couldn't be made", "FAILED", {
      tone: "danger",
      ...(canRetry ? { label: "Try again", action: { kind: "MAKE_VIDEO", blogPostId: id } } : {}),
    });
  }
  return fields("No version yet", "IDLE");
}

function withVideo(row: ContentRowView, t: TrackerRow): ContentRowView {
  const video = videoFields(t);
  const v = t.video;
  const canMakeVideo =
    t.postStatus !== "PUBLISHING" && !t.liveUrl && !v?.onWordPress && !v?.projectStatus && (!v?.status || v.status === "FAILED");
  return { ...row, video, canMakeVideo, filters: video ? [...row.filters, "VIDEOS"] : row.filters };
}

/**
 * The icon rail's columns for the rows in view: every destination any row has, in
 * the fixed order, plus a video slot when any row has or can make a video. Each row
 * fills the same slots (empty where it has nothing), so icons line up across rows.
 */
export function iconSlots(rows: ContentRowView[]): { destinations: Destination[]; video: boolean } {
  const present = new Set<Destination>();
  let video = false;
  for (const r of rows) {
    for (const p of r.tracker?.placements ?? []) if (p.state !== "NOT_MADE") present.add(p.destination);
    if (r.video || r.canMakeVideo) video = true;
  }
  return { destinations: DESTINATION_ORDER.filter((d) => present.has(d)), video };
}

/** The row as the Videos filter shows it. */
export const asVideoRow = (row: ContentRowView): ContentRowView =>
  row.video ? { ...row, ...row.video, dismissRunId: null, removableTopicId: null } : row;

export function buildContentRows(d: ContentData): ContentRowView[] {
  // Runs come newest first; the newest on a topic is the one that counts.
  const runByTopic = new Map([...d.runs].reverse().filter((r) => r.topicId).map((r) => [r.topicId!, r]));
  const rows: ContentRowView[] = [];
  const topicKeys = new Set<string>();

  for (const t of d.rows) {
    if (t.status === "REJECTED") continue; // listed from d.rejected, with its note
    topicKeys.add(t.key);
    rows.push(t.blogPostId ? withVideo(postRow(t), t) : ideaRow(t, runByTopic.get(t.key), d));
  }

  for (const run of d.runs) {
    // An idea row shows its own run. Once its draft exists, that row takes over.
    if (run.topicId && topicKeys.has(run.topicId)) continue;
    const who = { key: `run:${run.id}`, clientAccountId: run.clientAccountId, clientName: run.clientName, title: run.label, tracker: null };
    rows.push(
      run.status === "RUNNING"
        ? base(who, { statusLine: run.kind === "RESEARCH" ? RESEARCHING : WRITING, filters: ["IN_PROGRESS"] })
        : base(who, {
            statusLine: run.message ?? "This run didn't finish",
            tone: "danger",
            label: "Try again",
            action: { kind: "RETRY", runId: run.id },
            filters: ["NEEDS_YOU"],
            dismissRunId: run.id,
          })
    );
  }

  for (const list of d.keywordLists)
    rows.push(
      base(
        { key: `list:${list.id}`, clientAccountId: list.clientAccountId, clientName: list.clientName, title: "New blog ideas", tracker: null },
        {
          statusLine: `${list.ideas} new ${list.ideas === 1 ? "idea" : "ideas"} to choose from`,
          label: "Choose ideas",
          action: { kind: "CHOOSE", researchId: list.id },
          filters: ["NEEDS_YOU"],
        }
      )
    );

  for (const p of d.rejected)
    rows.push(
      base(
        { key: `rejected:${p.id}`, clientAccountId: p.clientAccountId, clientName: p.clientName, title: p.title, tracker: null },
        {
          statusLine: p.note ? `Rejected: ${p.note}` : "Rejected",
          label: "View draft",
          action: { kind: "PANEL", blogPostId: p.id },
          filters: ["REJECTED"],
        }
      )
    );

  return rows;
}

export type TrackedRun = { id: string; clientAccountId: string; label: string };

/**
 * What finished since the last look. A run missing from one client's data says
 * nothing when `scope` is another client, so only runs in scope are judged.
 */
export function settleRuns(
  tracked: TrackedRun[],
  runs: ContentRunView[],
  scope: string | undefined
): { tracked: TrackedRun[]; finished: { label: string; failed: boolean }[] } {
  const running = runs.filter((r) => r.status === "RUNNING");
  const finished: { label: string; failed: boolean }[] = [];
  const stillOut: TrackedRun[] = [];
  for (const t of tracked) {
    if (running.some((r) => r.id === t.id)) continue;
    if (scope && t.clientAccountId !== scope) {
      stillOut.push(t);
      continue;
    }
    finished.push({ label: t.label, failed: runs.some((r) => r.id === t.id && r.status === "FAILED") });
  }
  return {
    tracked: [...stillOut, ...running.map((r) => ({ id: r.id, clientAccountId: r.clientAccountId, label: r.label }))],
    finished,
  };
}

/** Keep the list fresh while anything on it can change by itself. */
export const shouldPoll = (d: ContentData) =>
  d.busyClientIds.length > 0 ||
  d.runs.some((r) => r.status === "RUNNING") ||
  d.rows.some((r) => r.video && (r.video.pendingFinal || r.video.projectStatus === "RUNNING" || r.video.status === "RENDERING"));

export function countByFilter(rows: ContentRowView[]): Record<ContentFilter, number> {
  const counts: Record<ContentFilter, number> = { NEEDS_YOU: 0, IDEAS: 0, IN_PROGRESS: 0, PUBLISHED: 0, VIDEOS: 0, REJECTED: 0 };
  for (const r of rows) for (const f of r.filters) counts[f]++;
  return counts;
}

export const defaultFilter = (counts: Record<ContentFilter, number>): ContentFilter => (counts.NEEDS_YOU > 0 ? "NEEDS_YOU" : "IDEAS");

export type ChooserRow = {
  keyword: string;
  title: string;
  service: string | null;
  label: "Good chance" | "Harder" | "Not worth writing" | "Not scored yet";
  ticked: boolean;
  tickable: boolean;
};

/** A keyword list as the team chooses from it, best first. */
export function chooserRows(rows: ResearchRow[]): ChooserRow[] {
  return [...rows]
    .sort((a, b) => b.score - a.score || Number(!!a.skipped) - Number(!!b.skipped))
    .map((r) => {
      const scored = !r.skipped;
      const label: ChooserRow["label"] = !scored ? "Not scored yet" : r.tier === "TIER_1" ? "Good chance" : r.tier === "TIER_2" ? "Harder" : "Not worth writing";
      return {
        keyword: r.keyword,
        title: r.workingTitle,
        service: r.service ?? null,
        label,
        ticked: scored && r.tier !== "SKIP",
        tickable: !scored || r.tier !== "SKIP",
      };
    });
}
