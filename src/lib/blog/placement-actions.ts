// Which actions a placement icon's menu offers, by state and destination.
// Client-safe (no server imports): the UI renders these and calls the existing
// server actions. Spec: docs/superpowers/specs/2026-11-04-content-placements-design.md
import type { ClientPlacement, PartRef, PlacementPart } from "./placements";

export type PlacementAction =
  | "review"
  | "edit_text"
  | "approve_post"
  | "reject"
  | "watch_video"
  | "share_video"
  | "open_video_editor"
  | "make_video"
  | "copy_youtube_description"
  | "view_progress"
  | "open_live"
  | "copy_link"
  | "edit_on_wordpress"
  | "see_why"
  | "retry"
  | "edit_and_retry"
  | "see_reason"
  | "copy_text"
  | "mark_posted"
  | "mark_not_posted";

export type ClientAction = "review" | "approve" | "request_changes" | "open_live";

/** Which part of the post panel an action opens. */
export type PanelFocus = "blog" | "social" | "video" | "publish";

const isVideo = (ref: PartRef) => ref.type === "youtube" || ref.type === "reel" || ref.type === "video";

export function teamActions(part: PlacementPart, ctx: { hasVideoProject: boolean; canEditOnWordPress: boolean }): PlacementAction[] {
  const editor: PlacementAction[] = ctx.hasVideoProject ? ["open_video_editor"] : [];
  const link: PlacementAction[] = part.url ? ["open_live", "copy_link"] : [];
  switch (part.state) {
    case "NEEDS_APPROVAL":
      if (isVideo(part.ref)) return part.waitingForWebsite ? ["watch_video", ...editor] : ["watch_video", "share_video", ...editor];
      return ["review", "edit_text", "approve_post", "reject"];
    case "GOING_OUT":
      return ["view_progress"];
    case "LIVE":
      if (!part.url) return [];
      if (part.ref.type === "wordpress") return [...link, ...(ctx.canEditOnWordPress ? (["edit_on_wordpress"] as const) : [])];
      if (part.ref.type === "youtube") return [...link, ...editor, "copy_youtube_description"];
      if (part.ref.type === "reel") return [...link, ...editor];
      return [...link, ...(part.marked ? (["mark_not_posted"] as const) : [])];
    case "FAILED":
      return isVideo(part.ref) ? ["see_why", "retry"] : ["see_why", "retry", "edit_and_retry"];
    case "REJECTED":
      return ["see_reason"];
    case "MANUAL":
      return ["copy_text", "mark_posted"];
    case "NOT_MADE":
      return ["make_video", ...editor];
  }
}

export function clientActions(part: ClientPlacement["parts"][number], ctx: { inClientReview: boolean }): ClientAction[] {
  if (part.state === "LIVE") return part.url ? ["open_live"] : [];
  if (part.state === "NEEDS_APPROVAL" && ctx.inClientReview) return ["review", "approve", "request_changes"];
  return [];
}

export function panelFocusFor(ref: PartRef): PanelFocus {
  if (ref.type === "wordpress") return "blog";
  if (ref.type === "social") return "social";
  return "video";
}

export const ACTION_LABEL: Record<PlacementAction, string> = {
  review: "Review",
  edit_text: "Edit text",
  approve_post: "Approve and post",
  reject: "Reject",
  watch_video: "Watch video",
  share_video: "Share",
  open_video_editor: "Open in video editor",
  make_video: "Make Q&A video",
  copy_youtube_description: "Copy YouTube description",
  view_progress: "View progress",
  open_live: "Open live post",
  copy_link: "Copy link",
  edit_on_wordpress: "Edit on WordPress",
  see_why: "See why",
  retry: "Retry",
  edit_and_retry: "Edit text and retry",
  see_reason: "See reason",
  copy_text: "Copy text",
  mark_posted: "Mark as posted",
  mark_not_posted: "Mark as not posted",
};

export const CLIENT_ACTION_LABEL: Record<ClientAction, string> = {
  review: "Review",
  approve: "Approve",
  request_changes: "Request changes",
  open_live: "Open live post",
};
