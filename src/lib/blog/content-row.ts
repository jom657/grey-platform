// Tools -> Content: what each row says and its one button. Pure and client-safe.
// The table in docs/superpowers/specs/2026-11-05-content-simple-workflow-design.md
// is the source of these words.
import type { BlogContentRunKind } from "@prisma/client";
import type { TrackerRow } from "./tracker";
import type { ClientReadiness } from "./content-runs";
import type { Destination, Placement, PlacementPart } from "./placements";
import type { ResearchRow } from "./research/score";
import { panelFocusFor, type PanelFocus } from "./placement-actions";

export type ContentFilter = "NEEDS_YOU" | "IDEAS" | "IN_PROGRESS" | "PUBLISHED" | "REJECTED";

export type ContentAction =
  | { kind: "WRITE"; topicId: string }
  | { kind: "RETRY"; runId: string }
  | { kind: "CHOOSE"; researchId: string }
  | { kind: "SETUP"; clientAccountId: string }
  | { kind: "PUBLISHING_SETUP"; clientAccountId: string }
  | { kind: "PANEL"; blogPostId: string; focus?: PanelFocus }
  | { kind: "LINK"; url: string };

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
};

const WRITING = "Writing now. You can leave this page";
const RESEARCHING = "Looking for ideas";
const PUBLISHING = "Publishing now";

/** The row is being worked on right now (shows a spinner). */
export const isWorkingLine = (line: string) => line === WRITING || line === RESEARCHING || line === PUBLISHING;

const names = (list: string[]) =>
  list.length <= 1 ? (list[0] ?? "") : `${list.slice(0, -1).join(", ")} and ${list[list.length - 1]}`;

const destinationsWhere = (placements: Placement[], match: (x: PlacementPart) => boolean) =>
  placements.filter((p) => p.parts.some(match)).map((p) => DESTINATION_NAME[p.destination]);

type Fields = Pick<ContentRowView, "statusLine"> & Partial<Pick<ContentRowView, "tone" | "label" | "primary" | "action" | "filters" | "dismissRunId" | "removableTopicId">>;

function base(r: { key: string; clientAccountId: string; clientName: string; title: string; tracker: TrackerRow | null }, f: Fields): ContentRowView {
  return { tone: "default", label: null, primary: false, action: null, filters: [], dismissRunId: null, removableTopicId: null, ...r, ...f };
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
        statusLine: "Nowhere to publish yet",
        tone: "warning",
        label: "Set up publishing",
        action: { kind: "PUBLISHING_SETUP", clientAccountId: t.clientAccountId },
        filters: ["NEEDS_YOU"],
      });
    return fromTracker(t, { statusLine: "Draft ready for you to read", label: "Review draft", primary: true, action: panel(), filters: ["NEEDS_YOU"] });
  }
  const videoReady = parts.some((x) => (x.ref.type === "youtube" || x.ref.type === "reel") && x.state === "NEEDS_APPROVAL" && !x.waitingForWebsite);
  if (videoReady) return fromTracker(t, { statusLine: "Video ready to share", label: "Share video", action: panel("video"), filters: alsoLive });

  const live = destinationsWhere(t.placements, (x) => x.state === "LIVE");
  return fromTracker(t, {
    statusLine: live.length ? `Published on ${names(live)}` : "Published",
    tone: "success",
    label: "Open post",
    action: t.liveUrl ? { kind: "LINK", url: t.liveUrl } : panel(),
    filters: ["PUBLISHED"],
  });
}

export function buildContentRows(d: ContentData): ContentRowView[] {
  // Runs come newest first; the newest on a topic is the one that counts.
  const runByTopic = new Map([...d.runs].reverse().filter((r) => r.topicId).map((r) => [r.topicId!, r]));
  const rows: ContentRowView[] = [];
  const topicKeys = new Set<string>();

  for (const t of d.rows) {
    if (t.status === "REJECTED") continue; // listed from d.rejected, with its note
    topicKeys.add(t.key);
    rows.push(t.blogPostId ? postRow(t) : ideaRow(t, runByTopic.get(t.key), d));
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
export const shouldPoll = (d: ContentData) => d.busyClientIds.length > 0 || d.runs.some((r) => r.status === "RUNNING");

export function countByFilter(rows: ContentRowView[]): Record<ContentFilter, number> {
  const counts: Record<ContentFilter, number> = { NEEDS_YOU: 0, IDEAS: 0, IN_PROGRESS: 0, PUBLISHED: 0, REJECTED: 0 };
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
