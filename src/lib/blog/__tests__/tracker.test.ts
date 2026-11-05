import { buildTrackerRows, clientTrackerRows, topicStatusAfterReject, type TrackerTopic, type TrackerPost } from "@/lib/blog/tracker";

const topic = (id: string, extra: Partial<TrackerTopic> = {}): TrackerTopic => ({
  id,
  clientAccountId: "cla",
  clientName: "Acme",
  topic: `${id} title`,
  keyword: `${id} kw`,
  angle: "how-to",
  serpScore: 70,
  currentRank: null,
  notes: "reddit.com (forum:1)",
  status: "QUEUED",
  source: "RESEARCH",
  position: 0,
  createdAt: new Date("2026-10-01T00:00:00Z"),
  ...extra,
});
const post = (id: string, extra: Partial<TrackerPost> = {}): TrackerPost => ({
  id,
  clientAccountId: "cla",
  clientName: "Acme",
  topicId: null,
  title: `${id} post`,
  keyword: `${id} kw`,
  status: "PENDING_APPROVAL",
  wpUrl: null,
  publishedAt: null,
  createdAt: new Date("2026-10-02T00:00:00Z"),
  wordCount: 1500,
  ...extra,
});

it("one row per topic, joined to its latest post, ordered in progress → planned → published", () => {
  const rows = buildTrackerRows(
    [
      topic("t1", { position: 2 }),
      topic("t2", { status: "PARKED", serpScore: 40 }),
      topic("t3", { status: "USED" }),
      topic("t4", { status: "USED" }),
      topic("t5", { source: "QUEUED", position: 1 }),
    ],
    [
      post("p3", { topicId: "t3" }),
      post("p4old", { topicId: "t4", status: "FAILED", createdAt: new Date("2026-09-01T00:00:00Z") }),
      post("p4", { topicId: "t4", status: "PUBLISHED", wpUrl: "https://acme.com/p4/", publishedAt: new Date("2026-10-03T00:00:00Z") }),
    ]
  );
  expect(rows.map((r) => [r.key, r.status])).toEqual([
    ["t3", "DRAFT"],
    ["t5", "QUEUED"],
    ["t1", "IDEA_TIER_1"],
    ["t2", "IDEA_TIER_2"],
    ["t4", "PUBLISHED"],
  ]);
  const published = rows.find((r) => r.key === "t4")!;
  expect(published).toMatchObject({ title: "p4 post", liveUrl: "https://acme.com/p4/", wordCount: 1500, blogPostId: "p4" });
  expect(rows.find((r) => r.key === "t1")).toMatchObject({ title: "t1 title", wordCount: null, blogPostId: null, serpScore: 70 });
});

it("a rejected draft whose topic went back to the queue shows as the idea again", () => {
  const rows = buildTrackerRows([topic("t1")], [post("p1", { topicId: "t1", status: "REJECTED" })]);
  expect(rows[0]).toMatchObject({ status: "IDEA_TIER_1", blogPostId: null });
});

it("a rejected harder research topic goes back to parked", () => {
  expect(topicStatusAfterReject({ source: "RESEARCH", serpScore: 59 })).toBe("PARKED");
  expect(topicStatusAfterReject({ source: "RESEARCH", serpScore: 60 })).toBe("QUEUED");
  expect(topicStatusAfterReject({ source: "RESEARCH", serpScore: null })).toBe("PARKED");
  expect(topicStatusAfterReject({ source: "QUEUED", serpScore: 10 })).toBe("QUEUED");
});

it("a rejected draft whose topic was parked shows as the idea again, hidden from clients", () => {
  const rows = buildTrackerRows([topic("t1", { status: "PARKED", serpScore: 40 })], [post("p1", { topicId: "t1", status: "REJECTED" })]);
  expect(rows[0]).toMatchObject({ status: "IDEA_TIER_2", blogPostId: null });
  expect(clientTrackerRows(rows)).toEqual([]);
});

it("rows carry the topic source", () => {
  expect(buildTrackerRows([topic("t1")], [])[0].topicSource).toBe("RESEARCH");
  expect(buildTrackerRows([], [post("p1")])[0].topicSource).toBeNull();
});

it("keeps posts written before research existed as their own rows", () => {
  const rows = buildTrackerRows([], [post("legacy", { status: "PARTIAL", wpUrl: "https://acme.com/x/" })]);
  expect(rows).toEqual([expect.objectContaining({ key: "post:legacy", status: "PUBLISHED", angle: null, serpScore: null })]);
});

it("client view hides Tier 2, rejected rows and every internal column", () => {
  const rows = buildTrackerRows(
    [topic("t1"), topic("t2", { status: "PARKED" }), topic("t3", { status: "USED" })],
    [post("p3", { topicId: "t3", status: "PUBLISHED", wpUrl: "https://acme.com/p3/", publishedAt: new Date("2026-10-03T00:00:00Z") }), post("rej", { status: "REJECTED" })]
  );
  const client = clientTrackerRows(rows);
  // Client-safe placement fields only (no scores, notes, errors).
  const safe = (blogPostId: string | null) => ({ placements: [], blogPostId, inClientReview: false, kind: "AUTHORITY", localArea: null });
  expect(client).toEqual([
    { key: "t1", title: "t1 title", status: "Planned", liveUrl: null, publishedAt: null, ...safe(null) },
    {
      key: "t3",
      title: "p3 post",
      status: "Published",
      liveUrl: "https://acme.com/p3/",
      publishedAt: new Date("2026-10-03T00:00:00Z"),
      ...safe("p3"),
    },
  ]);
});

it("maps the client review stages for team and client", () => {
  const rows = buildTrackerRows(
    [topic("a", { status: "USED" }), topic("b", { status: "USED" }), topic("c", { status: "USED" }), topic("d", { status: "USED" })],
    [
      post("pa", { topicId: "a", status: "PENDING_APPROVAL" }),
      post("pb", { topicId: "b", status: "CLIENT_REVIEW" }),
      post("pc", { topicId: "c", status: "CHANGES_REQUESTED" }),
      post("pd", { topicId: "d", status: "APPROVED" }),
    ]
  );
  const byKey = Object.fromEntries(rows.map((r) => [r.key, r.status]));
  expect(byKey).toEqual({ a: "DRAFT", b: "WITH_CLIENT", c: "CHANGES_REQUESTED", d: "APPROVED" });
  const client = Object.fromEntries(clientTrackerRows(rows).map((r) => [r.key, r.status]));
  expect(client).toEqual({ a: "In progress", b: "Needs your approval", c: "Changes requested", d: "Approved" });
});

it("carries the post kind and local area onto the row", () => {
  const rows = buildTrackerRows(
    [topic("t1", { status: "USED" })],
    [post("p1", { kind: "LOCAL", localArea: "Hyde Park" }), post("p2", { topicId: "t1" })]
  );
  const local = rows.find((r) => r.blogPostId === "p1")!;
  expect(local).toMatchObject({ kind: "LOCAL", localArea: "Hyde Park" });
  expect(rows.find((r) => r.blogPostId === "p2")).toMatchObject({ kind: "AUTHORITY", localArea: null });
});

describe("placements", () => {
  const input = (over: Partial<NonNullable<TrackerPost["placementInput"]>> = {}): NonNullable<TrackerPost["placementInput"]> => ({
    status: "PUBLISHED",
    wpPostId: 9,
    wpUrl: "https://acme.com/p/",
    publishedAt: new Date("2026-11-02T00:00:00Z"),
    error: null,
    wordpressConfigured: true,
    socialPosts: [
      { channel: "GBP", status: "FAILED", url: null, error: "GBP down", publishedAt: null, markedPostedById: null },
      { channel: "LINKEDIN", status: "MANUAL", url: null, error: null, publishedAt: null, markedPostedById: null },
    ],
    video: null,
    connections: { youtube: false, facebook: false, instagram: false },
    ...over,
  });

  it("row carries placements from placementInput", () => {
    const [row] = buildTrackerRows(
      [],
      [
        post("p1", {
          status: "PUBLISHED",
          wpUrl: "https://acme.com/p/",
          placementInput: input(),
          wpEditUrl: "https://acme.com/wp-admin/post.php?post=9&action=edit",
          videoProjectId: "vp1",
          manualTexts: { LINKEDIN: "Read our post" },
        }),
      ]
    );
    expect(row.placements.map((p) => `${p.destination} ${p.state}`)).toEqual(["WEBSITE LIVE", "GOOGLE FAILED", "LINKEDIN MANUAL"]);
    expect(row).toMatchObject({
      postStatus: "PUBLISHED",
      wpEditUrl: "https://acme.com/wp-admin/post.php?post=9&action=edit",
      videoProjectId: "vp1",
      manualTexts: { LINKEDIN: "Read our post" },
    });
  });

  it("topic without a post has no placements", () => {
    const [row] = buildTrackerRows([topic("t1")], []);
    expect(row).toMatchObject({ placements: [], postStatus: null, wpEditUrl: null, videoProjectId: null, manualTexts: {} });
  });

  it("client row hides failed placements", () => {
    const rows = buildTrackerRows([], [post("p1", { status: "PUBLISHED", wpUrl: "https://acme.com/p/", placementInput: input() })]);
    const [c] = clientTrackerRows(rows);
    expect(c.placements.map((p) => `${p.destination} ${p.state}`)).toEqual(["WEBSITE LIVE", "GOOGLE GOING_OUT"]);
    expect(c).toMatchObject({ blogPostId: "p1", inClientReview: false, kind: "AUTHORITY", localArea: null });
    expect(JSON.stringify(c)).not.toContain("GBP down");
  });
});
