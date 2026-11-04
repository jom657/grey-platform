import { buildPlacements, clientPlacements, countLive, worstState, type PlacementInput } from "../placements";

type Social = PlacementInput["socialPosts"][number];
const social = (channel: Social["channel"], status: Social["status"], over: Partial<Social> = {}): Social => ({
  channel,
  status,
  url: status === "PUBLISHED" ? `https://${channel.toLowerCase()}.example/p` : null,
  error: status === "FAILED" ? `${channel} broke` : null,
  publishedAt: status === "PUBLISHED" ? new Date("2026-11-02T03:00:00Z") : null,
  markedPostedById: null,
  ...over,
});

const base = (over: Partial<PlacementInput> = {}): PlacementInput => ({
  status: "PENDING_APPROVAL",
  wpPostId: null,
  wpUrl: null,
  publishedAt: null,
  error: null,
  wordpressConfigured: true,
  socialPosts: [],
  video: null,
  connections: { youtube: true, facebook: true, instagram: true },
  ...over,
});

const readyVideo = (over: Partial<NonNullable<PlacementInput["video"]>> = {}): NonNullable<PlacementInput["video"]> => ({
  status: "READY",
  youtubeStatus: null,
  youtubeUrl: null,
  youtubeError: null,
  youtubeUploadedAt: null,
  shares: [],
  ...over,
});

const summary = (p: PlacementInput) =>
  buildPlacements(p)
    .filter((x) => x.destination !== "YOUTUBE" || x.parts[0].ref.type !== "video")
    .map((x) => `${x.destination} ${x.state}`);

const live = { status: "PUBLISHED" as const, wpPostId: 7, wpUrl: "https://acme.com/p", publishedAt: new Date("2026-11-02T03:00:00Z") };

test("draft post: website and GBP need approval", () => {
  expect(summary(base({ socialPosts: [social("GBP", "PENDING")] }))).toEqual(["WEBSITE NEEDS_APPROVAL", "GOOGLE NEEDS_APPROVAL"]);
});

test("live website, GBP not chosen yet needs approval", () => {
  expect(summary(base({ ...live, status: "PARTIAL", socialPosts: [social("GBP", "PENDING")] }))).toEqual([
    "WEBSITE LIVE",
    "GOOGLE NEEDS_APPROVAL",
  ]);
});

test("approved post goes out", () => {
  expect(summary(base({ status: "APPROVED", socialPosts: [social("GBP", "PENDING")] }))).toEqual(["WEBSITE GOING_OUT", "GOOGLE GOING_OUT"]);
});

test("skipped rows hidden, no wordpress means no website icon", () => {
  const out = buildPlacements(base({ wordpressConfigured: false, socialPosts: [social("GBP", "SKIPPED")] }));
  expect(out).toHaveLength(1);
  expect(out[0]).toMatchObject({ destination: "YOUTUBE", state: "NOT_MADE" });
  expect(out[0].parts[0].ref).toEqual({ type: "video" });
});

test("facebook post and reel merge into one icon with the worst state", () => {
  const out = buildPlacements(
    base({
      ...live,
      socialPosts: [social("FACEBOOK", "PUBLISHED")],
      video: readyVideo({ shares: [{ channel: "FACEBOOK", status: "FAILED", url: null, error: "limit", sharedAt: null }] }),
      connections: { youtube: false, facebook: true, instagram: false },
    })
  );
  const fb = out.filter((p) => p.destination === "FACEBOOK");
  expect(fb).toHaveLength(1);
  expect(fb[0].state).toBe("FAILED");
  expect(fb[0].parts.map((x) => [x.kind, x.state])).toEqual([
    ["post", "LIVE"],
    ["reel", "FAILED"],
  ]);
});

test("reel ready but not shared needs approval only when connected", () => {
  const off = base({ ...live, video: readyVideo(), connections: { youtube: false, facebook: false, instagram: false } });
  expect(buildPlacements(off).some((p) => p.destination === "FACEBOOK")).toBe(false);
  const on = base({ ...live, video: readyVideo(), connections: { youtube: false, facebook: true, instagram: false } });
  expect(buildPlacements(on).find((p) => p.destination === "FACEBOOK")?.state).toBe("NEEDS_APPROVAL");
});

test.each([
  ["UPLOADED", "LIVE"],
  ["UPLOADING", "GOING_OUT"],
  ["FAILED", "FAILED"],
  [null, "NEEDS_APPROVAL"],
])("youtube %s is %s", (yt, want) => {
  const out = buildPlacements(
    base({ ...live, video: readyVideo({ youtubeStatus: yt, youtubeUrl: yt === "UPLOADED" ? "https://youtu.be/x" : null }) })
  );
  expect(out.find((p) => p.destination === "YOUTUBE")?.state).toBe(want);
});

test("rejected post marks every part rejected", () => {
  const out = buildPlacements(base({ status: "REJECTED", socialPosts: [social("GBP", "PENDING"), social("FACEBOOK", "PENDING")] }));
  expect(out.map((p) => p.state)).toEqual(["REJECTED", "REJECTED", "REJECTED"]);
  expect(out.some((p) => p.parts.some((x) => x.ref.type === "video"))).toBe(false);
});

test("wordpress failure is failed with the post error", () => {
  const out = buildPlacements(base({ status: "FAILED", error: "WordPress said 401" }));
  expect(out[0]).toMatchObject({ destination: "WEBSITE", state: "FAILED" });
  expect(out[0].parts[0].error).toBe("WordPress said 401");
});

test("manual channel is manual, marked manual is live and marked", () => {
  const out = buildPlacements(
    base({
      ...live,
      socialPosts: [
        social("LINKEDIN", "MANUAL"),
        social("X", "PUBLISHED", { markedPostedById: "u1", url: "https://x.com/a/1" }),
      ],
    })
  );
  const li = out.find((p) => p.destination === "LINKEDIN")!;
  const x = out.find((p) => p.destination === "X")!;
  expect(li.state).toBe("MANUAL");
  expect(x.state).toBe("LIVE");
  expect(x.parts[0].marked).toBe(true);
  expect(li.parts[0].marked).toBe(false);
});

test("live post with no video gets no not-made part", () => {
  expect(buildPlacements(base({ ...live })).some((p) => p.state === "NOT_MADE")).toBe(false);
});

test("order is website, google, youtube, facebook, instagram, manual", () => {
  const out = buildPlacements(
    base({
      ...live,
      socialPosts: [social("PINTEREST", "MANUAL"), social("INSTAGRAM", "PENDING"), social("FACEBOOK", "PENDING"), social("GBP", "PENDING"), social("LINKEDIN", "MANUAL"), social("X", "MANUAL")],
      video: readyVideo(),
    })
  );
  expect(out.map((p) => p.destination)).toEqual(["WEBSITE", "GOOGLE", "YOUTUBE", "FACEBOOK", "INSTAGRAM", "LINKEDIN", "X", "PINTEREST"]);
});

test("worstState order", () => {
  expect(worstState(["LIVE", "GOING_OUT", "FAILED"])).toBe("FAILED");
  expect(worstState(["LIVE", "MANUAL"])).toBe("MANUAL");
  expect(worstState(["GOING_OUT", "NEEDS_APPROVAL"])).toBe("NEEDS_APPROVAL");
  expect(worstState(["LIVE"])).toBe("LIVE");
});

test("client: failed becomes going out without error, manual and not-made hidden", () => {
  const team = buildPlacements(
    base({
      ...live,
      socialPosts: [social("GBP", "FAILED"), social("LINKEDIN", "MANUAL")],
      video: readyVideo({ shares: [{ channel: "INSTAGRAM", status: "FAILED", url: null, error: "boom", sharedAt: null }] }),
      connections: { youtube: false, facebook: false, instagram: true },
    })
  );
  const c = clientPlacements(team, { inClientReview: false });
  expect(c.map((p) => `${p.destination} ${p.state}`)).toEqual(["WEBSITE LIVE", "GOOGLE GOING_OUT", "INSTAGRAM GOING_OUT"]);
  expect(JSON.stringify(c)).not.toMatch(/boom|broke|error/);
  const noVideo = clientPlacements(buildPlacements(base({ wordpressConfigured: false })), { inClientReview: false });
  expect(noVideo).toEqual([]);
});

test("client: needs-approval parts only in client review", () => {
  const draft = buildPlacements(base({ socialPosts: [social("GBP", "PENDING")] }));
  expect(clientPlacements(draft, { inClientReview: false })).toEqual([]);
  expect(clientPlacements(draft, { inClientReview: true }).map((p) => `${p.destination} ${p.state}`)).toEqual([
    "WEBSITE NEEDS_APPROVAL",
    "GOOGLE NEEDS_APPROVAL",
  ]);
  const partly = buildPlacements(base({ ...live, status: "PARTIAL", socialPosts: [social("GBP", "PENDING")] }));
  expect(clientPlacements(partly, { inClientReview: false }).map((p) => p.destination)).toEqual(["WEBSITE"]);
});

test("countLive uses the Manila calendar month", () => {
  const lp = (liveAt: string) => ({
    destination: "WEBSITE" as const,
    state: "LIVE" as const,
    parts: [{ kind: "page" as const, state: "LIVE" as const, url: "https://a", liveAt: new Date(liveAt) }],
  });
  const now = new Date("2026-11-04T02:00:00Z");
  const r = countLive([[lp("2026-10-31T17:00:00Z")], [lp("2026-10-31T15:00:00Z")]], now);
  expect(r).toEqual({ thisMonth: 1, thisMonthPosts: 1, allTime: 2 });
});

describe("review fixes", () => {
  test("a failed GBP-only publish doesn't mark the website failed", () => {
    // rollupStatus("untried", [FAILED]) → post FAILED with no error and no wpPostId
    const out = buildPlacements(base({ status: "FAILED", error: null, socialPosts: [social("GBP", "FAILED")] }));
    expect(out.find((p) => p.destination === "WEBSITE")?.state).toBe("NEEDS_APPROVAL");
    expect(out.find((p) => p.destination === "GOOGLE")?.state).toBe("FAILED");
  });

  test("a failed WordPress publish after GBP went live is failed even when the post is PARTIAL", () => {
    const out = buildPlacements(base({ status: "PARTIAL", error: "WordPress said 500", socialPosts: [social("GBP", "PUBLISHED")] }));
    const web = out.find((p) => p.destination === "WEBSITE")!;
    expect(web.state).toBe("FAILED");
    expect(web.parts[0].error).toBe("WordPress said 500");
  });

  test("video parts wait for the website while WordPress is set up and the post isn't on it", () => {
    const out = buildPlacements(base({ video: readyVideo(), connections: { youtube: true, facebook: true, instagram: false } }));
    const parts = out.filter((p) => p.destination === "YOUTUBE" || p.destination === "FACEBOOK").flatMap((p) => p.parts);
    expect(parts.length).toBe(2);
    expect(parts.every((x) => x.state === "NEEDS_APPROVAL" && x.waitingForWebsite)).toBe(true);
    const noWp = buildPlacements(base({ wordpressConfigured: false, video: readyVideo() }));
    expect(noWp.find((p) => p.destination === "YOUTUBE")!.parts[0].waitingForWebsite).toBe(false);
    const live = buildPlacements(base({ status: "PUBLISHED", wpPostId: 7, wpUrl: "https://acme.com/p", video: readyVideo() }));
    expect(live.find((p) => p.destination === "YOUTUBE")!.parts[0].waitingForWebsite).toBe(false);
  });
});
