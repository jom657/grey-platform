import { needsYouCounts, needsYouKeys } from "../needs-you";
import type { TrackerRow } from "../tracker";
import type { Placement } from "../placements";

const row = (over: Partial<TrackerRow> = {}): TrackerRow => ({
  key: "k",
  clientAccountId: "c",
  clientName: "Acme",
  title: "T",
  keyword: null,
  angle: null,
  serpScore: null,
  currentRank: null,
  status: "DRAFT",
  liveUrl: null,
  publishedAt: null,
  wordCount: null,
  notes: null,
  blogPostId: "p",
  removableTopicId: null,
  kind: "AUTHORITY",
  localArea: null,
  placements: [],
  postStatus: null,
  wpEditUrl: null,
  videoProjectId: null,
  manualTexts: {},
  ...over,
});

const pl = (ref: Placement["parts"][number]["ref"], state: Placement["state"]): Placement => ({
  destination: "YOUTUBE",
  state,
  parts: [{ kind: "short", ref, state, url: null, error: null, liveAt: null, marked: false }],
});

it("drafts", () => expect(needsYouKeys(row({ postStatus: "PENDING_APPROVAL" }))).toEqual(["DRAFTS"]));
it("changes", () => expect(needsYouKeys(row({ postStatus: "CHANGES_REQUESTED" }))).toEqual(["CHANGES"]));
it("client approved", () => expect(needsYouKeys(row({ postStatus: "APPROVED" }))).toEqual(["CLIENT_APPROVED"]));
it("videos to share", () => {
  expect(needsYouKeys(row({ postStatus: "PUBLISHED", placements: [pl({ type: "youtube" }, "NEEDS_APPROVAL")] }))).toEqual(["VIDEOS"]);
  expect(needsYouKeys(row({ postStatus: "PUBLISHED", placements: [pl({ type: "reel", channel: "FACEBOOK" }, "NEEDS_APPROVAL")] }))).toEqual(["VIDEOS"]);
  expect(needsYouKeys(row({ postStatus: "PUBLISHED", placements: [pl({ type: "video" }, "NOT_MADE")] }))).toEqual([]);
});
it("failed", () =>
  expect(needsYouKeys(row({ postStatus: "PARTIAL", placements: [pl({ type: "social", channel: "GBP" }, "FAILED")] }))).toEqual(["FAILED"]));
it("published with nothing waiting has no keys", () => expect(needsYouKeys(row({ postStatus: "PUBLISHED" }))).toEqual([]));

it("counts add pending keyword lists", () => {
  expect(
    needsYouCounts(
      [row({ postStatus: "PENDING_APPROVAL" }), row({ postStatus: "PENDING_APPROVAL" }), row({ postStatus: "APPROVED" }), row({ blogPostId: null })],
      3
    )
  ).toEqual({ DRAFTS: 2, KEYWORDS: 3, CHANGES: 0, CLIENT_APPROVED: 1, VIDEOS: 0, FAILED: 0 });
});

it("videos waiting for the website don't count as videos to share", () => {
  const waiting: Placement = {
    destination: "YOUTUBE",
    state: "NEEDS_APPROVAL",
    parts: [{ kind: "short", ref: { type: "youtube" }, state: "NEEDS_APPROVAL", url: null, error: null, liveAt: null, marked: false, waitingForWebsite: true }],
  };
  expect(needsYouKeys(row({ postStatus: "PENDING_APPROVAL", placements: [waiting] }))).toEqual(["DRAFTS"]);
});
