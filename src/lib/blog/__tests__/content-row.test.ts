import { asVideoRow, buildContentRows, chooserRows, countByFilter, defaultFilter, iconSlots, settleRuns, shouldPoll, type ContentData, type ContentRunView } from "../content-row";
import type { TrackerRow } from "../tracker";
import type { Placement, PlacementPart } from "../placements";
import type { ResearchRow } from "../research/score";

const row = (over: Partial<TrackerRow> = {}): TrackerRow => ({
  key: "t1",
  clientAccountId: "c1",
  clientName: "Acme",
  title: "AC repair",
  keyword: null,
  angle: null,
  serpScore: null,
  currentRank: null,
  status: "IDEA_TIER_1",
  liveUrl: null,
  publishedAt: null,
  wordCount: null,
  notes: null,
  blogPostId: null,
  removableTopicId: "t1",
  topicSource: "RESEARCH",
  kind: "AUTHORITY",
  localArea: null,
  placements: [],
  postStatus: null,
  wpEditUrl: null,
  driveDelivery: false,
  videoProjectId: null,
  video: null,
  manualTexts: {},
  ...over,
});

const part = (over: Partial<PlacementPart>): PlacementPart => ({
  kind: "post",
  ref: { type: "social", channel: "GBP" },
  state: "NEEDS_APPROVAL",
  url: null,
  error: null,
  liveAt: null,
  marked: false,
  ...over,
});
const placement = (destination: Placement["destination"], ...parts: PlacementPart[]): Placement => ({ destination, state: parts[0].state, parts });
const website = (state: PlacementPart["state"] = "NEEDS_APPROVAL") => placement("WEBSITE", part({ kind: "page", ref: { type: "wordpress" }, state }));
const google = (state: PlacementPart["state"] = "NEEDS_APPROVAL") => placement("GOOGLE", part({ state }));

const post = (postStatus: TrackerRow["postStatus"], over: Partial<TrackerRow> = {}) =>
  row({ postStatus, blogPostId: "p1", removableTopicId: null, placements: [website()], ...over });

const data = (over: Partial<ContentData> = {}): ContentData => ({ rows: [], runs: [], keywordLists: [], rejected: [], readiness: {}, busyClientIds: [], ...over });
const one = (r: TrackerRow, over: Partial<ContentData> = {}) => buildContentRows(data({ rows: [r], ...over }))[0];
const run = (over: Partial<ContentRunView> = {}): ContentRunView => ({
  id: "run1",
  clientAccountId: "c1",
  clientName: "Acme",
  kind: "WRITE_TOPIC",
  topicId: "t1",
  label: "AC repair",
  status: "RUNNING",
  message: null,
  ...over,
});

describe("ideas", () => {
  it.each([
    [row({ serpScore: 60 }), "Good chance to rank", true],
    [row({ serpScore: 59, status: "IDEA_TIER_2" }), "Harder to rank", true],
    [row({ serpScore: null }), "Not scored yet", true],
    [row({ status: "QUEUED", topicSource: "QUEUED" }), "Added by your team", true],
  ])("%#: %s", (r, line, primary) => {
    expect(one(r)).toMatchObject({
      statusLine: line,
      label: "Write this post",
      primary,
      action: { kind: "WRITE", topicId: "t1" },
      filters: ["IDEAS"],
      removableTopicId: "t1",
    });
  });

  it("a team-typed topic reads as the team's even with a score", () => {
    expect(one(row({ status: "QUEUED", topicSource: "QUEUED", serpScore: 80 })).statusLine).toBe("Added by your team");
  });

  it("incomplete setup offers Finish setup", () => {
    expect(one(row({ serpScore: 70 }), { readiness: { c1: { missing: ["WEBSITE"], cancelled: false } } })).toMatchObject({
      statusLine: "Needs setup first",
      label: "Finish setup",
      action: { kind: "SETUP", clientAccountId: "c1" },
      filters: ["IDEAS"],
    });
  });

  it("a cancelled client has no button", () => {
    expect(one(row(), { readiness: { c1: { missing: [], cancelled: true } } })).toMatchObject({
      statusLine: "This client is cancelled",
      label: null,
      action: null,
    });
  });

  it("a busy client waits, and the idea can still be removed", () => {
    expect(one(row(), { busyClientIds: ["c1"] })).toMatchObject({
      statusLine: "Waiting for the current post to finish",
      label: null,
      action: null,
      removableTopicId: "t1",
    });
  });
});

describe("runs", () => {
  it("a running run on the idea shows writing, in progress only", () => {
    expect(one(row(), { runs: [run()], busyClientIds: ["c1"] })).toMatchObject({
      statusLine: "Writing now. You can leave this page",
      label: null,
      action: null,
      filters: ["IN_PROGRESS"],
      removableTopicId: null,
    });
  });

  it("a failed run on the idea offers Try again in Needs you", () => {
    expect(one(row(), { runs: [run({ status: "FAILED", message: "No draft was saved." })] })).toMatchObject({
      statusLine: "No draft was saved.",
      tone: "danger",
      label: "Try again",
      action: { kind: "RETRY", runId: "run1" },
      filters: ["NEEDS_YOU"],
      dismissRunId: "run1",
    });
  });

  it("the newest run on a topic wins", () => {
    const r = one(row(), { runs: [run({ id: "new" }), run({ id: "old", status: "FAILED", message: "Nope" })] });
    expect(r.statusLine).toBe("Writing now. You can leave this page");
  });

  it("runs with no idea row get their own row", () => {
    const rows = buildContentRows(
      data({ runs: [run({ id: "a", kind: "WRITE_NEXT", topicId: null, label: "New post" }), run({ id: "b", clientAccountId: "c2", kind: "RESEARCH", topicId: null, label: "New ideas" })] })
    );
    expect(rows.map((r) => [r.title, r.statusLine, r.filters])).toEqual([
      ["New post", "Writing now. You can leave this page", ["IN_PROGRESS"]],
      ["New ideas", "Looking for ideas", ["IN_PROGRESS"]],
    ]);
  });

  it("a failed run with no idea row keeps its reason and a dismiss", () => {
    const [r] = buildContentRows(data({ runs: [run({ kind: "WRITE_NEXT", topicId: null, status: "FAILED", message: "Nope" })] }));
    expect(r).toMatchObject({ statusLine: "Nope", label: "Try again", filters: ["NEEDS_YOU"], dismissRunId: "run1" });
  });

  it("a run whose draft just arrived doesn't add a second row", () => {
    const rows = buildContentRows(data({ rows: [post("PENDING_APPROVAL", { key: "t1" })], runs: [run()] }));
    expect(rows).toHaveLength(1);
    expect(rows[0].label).toBe("Review draft");
  });
});

it("a waiting keyword list asks you to choose", () => {
  const [r] = buildContentRows(data({ keywordLists: [{ id: "k1", clientAccountId: "c1", clientName: "Acme", ideas: 8 }] }));
  expect(r).toMatchObject({ statusLine: "8 new ideas to choose from", label: "Choose ideas", action: { kind: "CHOOSE", researchId: "k1" }, filters: ["NEEDS_YOU"] });
});

describe("posts", () => {
  it.each([
    [post("PENDING_APPROVAL"), "Draft ready for you to read", "Review draft", true, ["NEEDS_YOU"], undefined],
    [post("CHANGES_REQUESTED"), "The client asked for changes", "See changes", false, ["NEEDS_YOU"], undefined],
    [post("CLIENT_REVIEW"), "Waiting for the client to approve", "View draft", false, ["IN_PROGRESS"], undefined],
    [post("APPROVED"), "The client approved it", "Publish", true, ["NEEDS_YOU"], "publish"],
  ])("%#", (r, line, label, primary, filters, focus) => {
    expect(one(r)).toMatchObject({ statusLine: line, label, primary, filters, action: { kind: "PANEL", blogPostId: "p1", focus } });
  });

  it("publishing has no button", () => {
    expect(one(post("PUBLISHING"))).toMatchObject({ statusLine: "Publishing now", label: null, action: null, filters: ["IN_PROGRESS"] });
  });

  it("a draft with no destinations offers Set up publishing", () => {
    const noVideo = placement("YOUTUBE", part({ kind: "video", ref: { type: "video" }, state: "NOT_MADE" }));
    expect(one(post("PENDING_APPROVAL", { placements: [noVideo] }))).toMatchObject({
      statusLine: "Nowhere to publish the post yet",
      tone: "warning",
      label: "Set up publishing",
      action: { kind: "PUBLISHING_SETUP", clientAccountId: "c1" },
      filters: ["NEEDS_YOU"],
    });
  });

  it.each([[website()], [google()]])("%# has somewhere to go, so it's a normal draft", (p) => {
    expect(one(post("PENDING_APPROVAL", { placements: [p] })).label).toBe("Review draft");
  });

  it("a failure wins over changes and names where it failed", () => {
    const r = one(post("CHANGES_REQUESTED", { placements: [google("FAILED")] }));
    expect(r).toMatchObject({ statusLine: "Couldn't post to Google", tone: "danger", label: "Fix it", action: { kind: "PANEL", focus: "social" }, filters: ["NEEDS_YOU"] });
  });

  it("partly published with a failure is in Needs you and Published", () => {
    const r = one(post("PARTIAL", { status: "PUBLISHED", liveUrl: "https://a.com/p", placements: [website("LIVE"), google("FAILED")] }));
    expect(r).toMatchObject({ label: "Fix it", filters: ["NEEDS_YOU", "PUBLISHED"] });
  });

  it("a ready video on a published post asks to be posted, in the Post video dialog", () => {
    const reel = placement("FACEBOOK", part({ kind: "reel", ref: { type: "reel", channel: "FACEBOOK" } }));
    const r = one(post("PUBLISHED", { status: "PUBLISHED", liveUrl: "https://a.com/p", placements: [website("LIVE"), reel] }));
    expect(r).toMatchObject({ statusLine: "Video ready to post", label: "Post video", action: { kind: "VIDEO", blogPostId: "p1" }, filters: ["NEEDS_YOU", "PUBLISHED"] });
  });

  it("a video waiting for the website doesn't ask to be shared", () => {
    const reel = placement("FACEBOOK", part({ kind: "reel", ref: { type: "reel", channel: "FACEBOOK" }, waitingForWebsite: true }));
    expect(one(post("PENDING_APPROVAL", { placements: [website(), reel] })).label).toBe("Review draft");
  });

  it("the published line names only live destinations", () => {
    const facebook = placement("FACEBOOK", part({ state: "LIVE", ref: { type: "social", channel: "FACEBOOK" } }));
    const r = one(
      post("PUBLISHED", {
        status: "PUBLISHED",
        liveUrl: "https://a.com/p",
        placements: [website("LIVE"), google("LIVE"), facebook, placement("LINKEDIN", part({ state: "MANUAL", ref: { type: "social", channel: "LINKEDIN" } }))],
      })
    );
    expect(r).toMatchObject({
      statusLine: "Published on website, Google and Facebook",
      tone: "success",
      label: "Open post",
      action: { kind: "LINK", url: "https://a.com/p" },
      filters: ["PUBLISHED"],
    });
  });

  it("published with no website link opens the panel", () => {
    expect(one(post("PUBLISHED", { status: "PUBLISHED", placements: [google("LIVE")] })).action).toMatchObject({ kind: "PANEL", blogPostId: "p1" });
  });
});

describe("videos", () => {
  const video = (over: Partial<NonNullable<TrackerRow["video"]>> = {}): NonNullable<TrackerRow["video"]> => ({
    status: null,
    pendingFinal: false,
    projectStatus: null,
    versions: 0,
    onWordPress: false,
    ...over,
  });
  const reel = (over: Partial<PlacementPart> = {}) =>
    placement("FACEBOOK", part({ kind: "reel", ref: { type: "reel", channel: "FACEBOOK" }, ...over }));
  const youtube = (over: Partial<PlacementPart> = {}) => placement("YOUTUBE", part({ kind: "short", ref: { type: "youtube" }, ...over }));

  it("a draft with no video offers Make video and stays out of the Videos filter", () => {
    expect(one(post("PENDING_APPROVAL"))).toMatchObject({ canMakeVideo: true, video: null, filters: ["NEEDS_YOU"] });
  });

  it.each([
    ["an idea", row()],
    ["a post on WordPress", post("PUBLISHED", { status: "PUBLISHED", liveUrl: "https://a.com/p", video: video({ onWordPress: true }) })],
    ["a post being published", post("PUBLISHING")],
    ["a post with a video project", post("PENDING_APPROVAL", { video: video({ projectStatus: "IDLE" }) })],
  ])("%s can't start one from the list", (_name, r) => {
    expect(one(r).canMakeVideo).toBe(false);
  });

  it.each([
    ["the first version is being made", video({ projectStatus: "RUNNING" }), [], "Making the video", "Open video", false, "MAKING"],
    ["the final is being made", video({ projectStatus: "RUNNING", versions: 1, pendingFinal: true, status: "RENDERING" }), [], "Making the final version", "Open video", false, "MAKING"],
    ["a version waits to be chosen", video({ projectStatus: "IDLE", versions: 2 }), [], "New version to check", "Check and post", true, "REVIEW"],
    ["no version came out", video({ projectStatus: "IDLE" }), [], "No version yet", "Open video", false, "IDLE"],
    ["the editor run failed", video({ projectStatus: "FAILED" }), [], "The video couldn't be made", "Open video", false, "FAILED"],
    ["a video is waiting for the website", video({ status: "READY" }), [reel({ waitingForWebsite: true })], "Ready. It can be posted once the post is live", "Post video", false, "READY"],
    ["nothing is connected", video({ status: "READY" }), [], "Ready. Nothing connected to post it to", "Post video", false, "READY"],
    ["a share is going out", video({ status: "READY" }), [reel({ state: "GOING_OUT" })], "Sharing now", "Open video", false, "POSTING"],
  ])("%s", (_name, v, placements, line, label, primary, badge) => {
    const r = one(post("PENDING_APPROVAL", { video: v, placements: [website(), ...placements] }));
    expect(r.filters).toContain("VIDEOS");
    expect(r.video).toMatchObject({ statusLine: line, label, primary, badge, action: { kind: "VIDEO", blogPostId: "p1" } });
  });

  it("names where a finished video can still be posted", () => {
    const r = one(post("PUBLISHED", { status: "PUBLISHED", liveUrl: "https://a.com/p", video: video({ status: "READY", onWordPress: true }), placements: [website("LIVE"), youtube({ state: "LIVE" }), reel()] }));
    expect(r.video).toMatchObject({ statusLine: "Ready to post on Facebook", label: "Post video", primary: true, badge: "READY" });
  });

  it("names where it's live once nothing is left to post", () => {
    const r = one(post("PUBLISHED", { status: "PUBLISHED", liveUrl: "https://a.com/p", video: video({ status: "READY", onWordPress: true }), placements: [website("LIVE"), youtube({ state: "LIVE" }), reel({ state: "LIVE" })] }));
    expect(r.video).toMatchObject({ statusLine: "Posted on YouTube and Facebook", tone: "success", label: "Open video", badge: "POSTED" });
  });

  it("a post that failed comes first and doesn't count the post's own failures", () => {
    const r = one(post("PUBLISHED", { status: "PUBLISHED", liveUrl: "https://a.com/p", video: video({ status: "READY", onWordPress: true }), placements: [google("FAILED"), youtube({ state: "FAILED" }), reel()] }));
    expect(r.video).toMatchObject({ statusLine: "Couldn't post to YouTube", tone: "danger", label: "Fix it", badge: "FAILED" });
  });

  it("a Facebook post that's live doesn't read as a posted video", () => {
    const fbPost = placement("FACEBOOK", part({ state: "LIVE", ref: { type: "social", channel: "FACEBOOK" } }));
    const r = one(post("PUBLISHED", { status: "PUBLISHED", liveUrl: "https://a.com/p", video: video({ status: "READY", onWordPress: true }), placements: [website("LIVE"), fbPost] }));
    expect(r.video?.statusLine).toBe("Ready. Nothing connected to post it to");
  });

  it("ticked channels show on the icon while the final is made", () => {
    const r = one(post("PENDING_APPROVAL", { video: video({ projectStatus: "RUNNING", versions: 2, pendingFinal: true, waiting: ["YOUTUBE", "INSTAGRAM"] }) }));
    expect(r.video).toMatchObject({ badge: "MAKING", hover: "Making the final version. Then it posts to YouTube and Instagram" });
  });

  it("ticked channels waiting for the live post show as waiting, not as a job for someone", () => {
    const r = one(post("PENDING_APPROVAL", { video: video({ status: "READY", waiting: ["YOUTUBE"] }), placements: [website(), youtube({ waitingForWebsite: true })] }));
    expect(r.video).toMatchObject({ statusLine: "Posts to YouTube once the post is live", badge: "WAITING", label: "Open video", primary: false });
  });

  it("a failed older video with no project can be tried again from the row", () => {
    const r = one(post("PENDING_APPROVAL", { video: video({ status: "FAILED" }) }));
    expect(r.video).toMatchObject({ statusLine: "The video couldn't be made", tone: "danger", label: "Try again", action: { kind: "MAKE_VIDEO", blogPostId: "p1" } });
  });

  it("a version the post went live without can't be chosen", () => {
    const r = one(post("PUBLISHED", { status: "PUBLISHED", liveUrl: "https://a.com/p", video: video({ projectStatus: "IDLE", versions: 1, onWordPress: true }) }));
    expect(r.video).toMatchObject({ statusLine: "Not in the post: it went live first", label: "Open video", primary: false });
  });

  it("the Videos view shows the video's status and button instead of the post's", () => {
    const r = one(post("PENDING_APPROVAL", { video: video({ projectStatus: "IDLE", versions: 1 }) }));
    expect(r.label).toBe("Review draft");
    expect(asVideoRow(r)).toMatchObject({ statusLine: "New version to check", label: "Check and post", dismissRunId: null });
  });

  it("polls while a video is being made", () => {
    expect(shouldPoll(data({ rows: [post("PENDING_APPROVAL", { video: video({ projectStatus: "IDLE", versions: 1 }) })] }))).toBe(false);
    expect(shouldPoll(data({ rows: [post("PENDING_APPROVAL", { video: video({ projectStatus: "RUNNING" }) })] }))).toBe(true);
    expect(shouldPoll(data({ rows: [post("PENDING_APPROVAL", { video: video({ pendingFinal: true }) })] }))).toBe(true);
  });
});

describe("iconSlots: one icon column per destination across the rows in view", () => {
  it("lists every destination any row has, in the fixed order, and leaves out the no-video placeholder", () => {
    const rows = buildContentRows(
      data({
        rows: [
          post("PENDING_APPROVAL", { key: "a", blogPostId: "pa", placements: [placement("INSTAGRAM", part({ ref: { type: "social", channel: "INSTAGRAM" } })), website()] }),
          post("PENDING_APPROVAL", {
            key: "b",
            blogPostId: "pb",
            placements: [google(), placement("YOUTUBE", part({ kind: "video", ref: { type: "video" }, state: "NOT_MADE" }))],
          }),
        ],
      })
    );
    expect(iconSlots(rows)).toEqual({ destinations: ["WEBSITE", "GOOGLE", "INSTAGRAM"], video: true });
  });
  it("has no video slot when no row can have a video", () => {
    expect(iconSlots(buildContentRows(data({ rows: [row()] })))).toEqual({ destinations: [], video: false });
  });
});

it("rejected posts come from the rejected list, not tracker rows", () => {
  const rows = buildContentRows(
    data({
      rows: [post("REJECTED", { key: "post:p9", status: "REJECTED" })],
      rejected: [{ id: "p1", clientAccountId: "c1", clientName: "Acme", title: "Old draft", note: "Too generic", createdAt: new Date() }],
    })
  );
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({ title: "Old draft", statusLine: "Rejected: Too generic", label: "View draft", action: { kind: "PANEL", blogPostId: "p1" }, filters: ["REJECTED"] });
});

describe("settleRuns: what finished since the last look", () => {
  const tracked = [
    { id: "a", clientAccountId: "c1", label: "Post A" },
    { id: "b", clientAccountId: "c2", label: "Post B" },
  ];

  it("a run missing from another client's data isn't finished", () => {
    const r = settleRuns(tracked, [run({ id: "a", clientAccountId: "c1" })], "c1");
    expect(r.finished).toEqual([]);
    expect(r.tracked.map((t) => t.id).sort()).toEqual(["a", "b"]);
  });

  it("reports done and failed runs in scope, and tracks new ones", () => {
    const r = settleRuns(tracked, [run({ id: "a", clientAccountId: "c1", status: "FAILED", message: "x" }), run({ id: "n", clientAccountId: "c3", label: "New" })], undefined);
    expect(r.finished).toEqual([
      { label: "Post A", failed: true },
      { label: "Post B", failed: false },
    ]);
    expect(r.tracked).toEqual([{ id: "n", clientAccountId: "c3", label: "New" }]);
  });
});

it("polls while a run is active or a scheduled run has a client busy", () => {
  expect(shouldPoll(data())).toBe(false);
  expect(shouldPoll(data({ runs: [run({ status: "FAILED" })] }))).toBe(false);
  expect(shouldPoll(data({ runs: [run()] }))).toBe(true);
  expect(shouldPoll(data({ busyClientIds: ["c1"] }))).toBe(true);
});

it("counts rows per filter and opens on what needs you", () => {
  const rows = buildContentRows(data({ rows: [row(), post("PENDING_APPROVAL", { key: "t2" })] }));
  const counts = countByFilter(rows);
  expect(counts).toEqual({ NEEDS_YOU: 1, IDEAS: 1, IN_PROGRESS: 0, PUBLISHED: 0, VIDEOS: 0, REJECTED: 0 });
  expect(defaultFilter(counts)).toBe("NEEDS_YOU");
  expect(defaultFilter({ ...counts, NEEDS_YOU: 0 })).toBe("IDEAS");
});

it("the chooser labels keywords and ticks what's worth writing", () => {
  const r = (keyword: string, tier: ResearchRow["tier"], score: number, skipped?: string) =>
    ({ keyword, workingTitle: `${keyword} title`, service: "AC", tier, score, skipped } as unknown as ResearchRow);
  expect(chooserRows([r("low", "SKIP", 10), r("mid", "TIER_2", 40), r("top", "TIER_1", 80), r("none", "SKIP", 0, "No SERP results")])).toEqual([
    { keyword: "top", title: "top title", service: "AC", label: "Good chance", ticked: true, tickable: true },
    { keyword: "mid", title: "mid title", service: "AC", label: "Harder", ticked: true, tickable: true },
    { keyword: "low", title: "low title", service: "AC", label: "Not worth writing", ticked: false, tickable: false },
    { keyword: "none", title: "none title", service: "AC", label: "Not scored yet", ticked: false, tickable: true },
  ]);
});
