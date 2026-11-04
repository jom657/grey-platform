import { teamActions, clientActions, panelFocusFor, ACTION_LABEL } from "../placement-actions";
import type { PartRef, PlacementPart, PlacementState } from "../placements";

const WP: PartRef = { type: "wordpress" };
const GBP: PartRef = { type: "social", channel: "GBP" };
const YT: PartRef = { type: "youtube" };
const REEL: PartRef = { type: "reel", channel: "FACEBOOK" };
const VIDEO: PartRef = { type: "video" };

const p = (ref: PartRef, state: PlacementState, over: Partial<PlacementPart> = {}): PlacementPart => ({
  kind: "post",
  ref,
  state,
  url: state === "LIVE" ? "https://live.example/x" : null,
  error: null,
  liveAt: null,
  marked: false,
  ...over,
});

const ctx = { hasVideoProject: true, canEditOnWordPress: true };

test.each([
  ["needs approval, wordpress", p(WP, "NEEDS_APPROVAL"), ["review", "edit_text", "approve_post", "reject"]],
  ["needs approval, social", p(GBP, "NEEDS_APPROVAL"), ["review", "edit_text", "approve_post", "reject"]],
  ["needs approval, youtube", p(YT, "NEEDS_APPROVAL"), ["watch_video", "share_video", "open_video_editor"]],
  ["needs approval, reel", p(REEL, "NEEDS_APPROVAL"), ["watch_video", "share_video", "open_video_editor"]],
  ["going out", p(GBP, "GOING_OUT"), ["view_progress"]],
  ["live, wordpress", p(WP, "LIVE"), ["open_live", "copy_link", "edit_on_wordpress"]],
  ["live, social", p(GBP, "LIVE"), ["open_live", "copy_link"]],
  ["live, social marked", p({ type: "social", channel: "LINKEDIN" }, "LIVE", { marked: true }), ["open_live", "copy_link", "mark_not_posted"]],
  ["live, youtube", p(YT, "LIVE"), ["open_live", "copy_link", "open_video_editor", "copy_youtube_description"]],
  ["live, reel", p(REEL, "LIVE"), ["open_live", "copy_link", "open_video_editor"]],
  ["failed, social", p(GBP, "FAILED"), ["see_why", "retry", "edit_and_retry"]],
  ["failed, reel", p(REEL, "FAILED"), ["see_why", "retry"]],
  ["rejected", p(WP, "REJECTED"), ["see_reason"]],
  ["manual", p({ type: "social", channel: "X" }, "MANUAL"), ["copy_text", "mark_posted"]],
  ["not made", p(VIDEO, "NOT_MADE"), ["make_video", "open_video_editor"]],
])("%s", (_n, part, want) => {
  expect(teamActions(part, ctx)).toEqual(want);
});

test("video editor and wordpress edit only when available", () => {
  const none = { hasVideoProject: false, canEditOnWordPress: false };
  expect(teamActions(p(WP, "LIVE"), none)).toEqual(["open_live", "copy_link"]);
  expect(teamActions(p(VIDEO, "NOT_MADE"), none)).toEqual(["make_video"]);
  expect(teamActions(p(YT, "NEEDS_APPROVAL"), none)).toEqual(["watch_video", "share_video"]);
});

test("no url means no open or copy", () => {
  expect(teamActions(p(GBP, "LIVE", { url: null }), ctx)).toEqual([]);
});

test("client sees approve only in client review", () => {
  const needs = { kind: "post" as const, state: "NEEDS_APPROVAL" as const, url: null, liveAt: null };
  expect(clientActions(needs, { inClientReview: true })).toEqual(["review", "approve", "request_changes"]);
  expect(clientActions(needs, { inClientReview: false })).toEqual([]);
  expect(clientActions({ ...needs, state: "GOING_OUT" }, { inClientReview: true })).toEqual([]);
});

test("client live without url gets nothing", () => {
  const liveNoUrl = { kind: "post" as const, state: "LIVE" as const, url: null, liveAt: null };
  expect(clientActions(liveNoUrl, { inClientReview: false })).toEqual([]);
  expect(clientActions({ ...liveNoUrl, url: "https://a" }, { inClientReview: false })).toEqual(["open_live"]);
});

test("panel focus by ref", () => {
  expect(panelFocusFor(WP)).toBe("blog");
  expect(panelFocusFor(GBP)).toBe("social");
  expect(panelFocusFor(YT)).toBe("video");
  expect(panelFocusFor(REEL)).toBe("video");
  expect(panelFocusFor(VIDEO)).toBe("video");
});

test("every action has a label", () => {
  expect(ACTION_LABEL.approve_post).toBe("Approve and post");
  expect(Object.values(ACTION_LABEL).every((l) => l && !/[–—]/.test(l))).toBe(true);
});

test("a video waiting for the website offers no share", () => {
  expect(teamActions(p(YT, "NEEDS_APPROVAL", { waitingForWebsite: true }), ctx)).toEqual(["watch_video", "open_video_editor"]);
});
