/* eslint-disable @typescript-eslint/no-explicit-any */
const NOW = new Date("2026-12-20T10:00:00Z");
const d = (s: string) => new Date(s);

const spies: string[] = [];
const wheres: Record<string, any> = {};
let tables: Record<string, any[]> = {};
let hidden = new Set<string>();
let photosOn = true;

jest.mock("@/lib/tenant/db", () => ({
  tenantDb: (agencyId: string) => {
    spies.push(agencyId);
    const t = (name: string) => ({ findMany: jest.fn(async (a: any) => { wheres[name] = a.where; return agencyId === "A" ? tables[name] ?? [] : []; }) });
    return { blogPost: t("blog"), socialPost: t("social"), gbpPost: t("gbp"), gbpReviewRecord: t("reply"), seoFix: t("fix"), photoCandidate: t("photo") };
  },
}));
jest.mock("@/lib/agency-tasks/feature", () => ({ agencyHasTasks: jest.fn(async () => false) }));
jest.mock("@/lib/platform/modules", () => ({ isModuleEnabled: () => photosOn }));
jest.mock("@/lib/reports/work-items", () => ({
  listWorkItems: jest.fn(async () => tables.manual ?? []),
  listHidden: jest.fn(async () => hidden),
}));

import { readWorkDone, readWorkDoneRange } from "../work-done";

beforeEach(() => {
  spies.length = 0;
  hidden = new Set();
  photosOn = true;
  tables = {
    blog: [{ id: "b1", title: "Fix a leak", wpUrl: null, driveDocId: "doc1", publishedAt: d("2026-12-03T10:00:00Z") }],
    social: [
      { id: "s1", blogPostId: "b1", channel: "FACEBOOK", url: "https://fb/1" },
      { id: "s2", blogPostId: "b1", channel: "LINKEDIN", url: null },
      { id: "s3", blogPostId: "b1", channel: "WORDPRESS_COM", url: "https://wp/3" },
    ],
    gbp: [{ id: "g1", body: `${"x".repeat(90)}\nsecond`, publishedAt: d("2026-12-04T10:00:00Z") }],
    reply: ["r1", "r2", "r3"].map((id) => ({ id, postedAt: d("2026-12-01T09:00:00Z") })),
    fix: [
      { id: "f1", type: "TITLE_META", pageUrl: "https://x.com/a/b", doneAt: d("2026-12-05T10:00:00Z") },
      { id: "f2", type: "SCHEMA", pageUrl: "https://x.com/c", doneAt: d("2026-12-05T09:00:00Z") },
      { id: "f3", type: "REFRESH", pageUrl: "https://x.com/d", doneAt: d("2026-12-05T08:00:00Z") },
      { id: "f4", type: "CHECK_INDEXING", pageUrl: "https://x.com/e", doneAt: d("2026-12-05T07:00:00Z") },
    ],
    photo: [{ id: "p1", caption: "Van", wpUrl: "https://x.com/p", publishedAt: d("2026-12-06T10:00:00Z") }],
    manual: [{ id: "m1", doneOn: "2026-12-07", title: "Called the client", url: null }],
  };
});

const run = (o = {}) => readWorkDone("A", "c1", "2026-12", { now: NOW, ...o });

test("texts, urls and folded shares", async () => {
  const { items } = await run();
  const text = items.map((i) => i.text);
  expect(text).toEqual(expect.arrayContaining([
    "Blog post: Fix a leak",
    `Google post: ${"x".repeat(80)}…`,
    "Replied to 3 reviews",
    "Improved the title and description of /a/b",
    "Added search-result details to /c",
    "Refreshed the content of /d",
    "Asked Google to index /e",
    "Added a photo: Van",
    "Called the client",
  ]));
  const blog = items.find((i) => i.kind === "BLOG_POST")!;
  expect(blog.url).toBe("https://docs.google.com/document/d/doc1");
  expect(blog.shares).toEqual([
    { channel: "Facebook", url: "https://fb/1", refId: "s1" },
    { channel: "LinkedIn", url: null, refId: "s2" },
    { channel: "WordPress.com", url: "https://wp/3", refId: "s3" },
  ]);
  expect(items.filter((i) => i.kind === "BLOG_POST")).toHaveLength(1);
  expect(items.find((i) => i.kind === "MANUAL")!.ref).toBeNull();
  expect(items.find((i) => i.kind === "REVIEW_REPLY")).toMatchObject({ ref: null, refs: ["r1", "r2", "r3"] });
  expect(items[0].day >= items[items.length - 1].day).toBe(true);
});

test("hidden: dropped, reviews regroup, flagged under includeHidden, shares drop", async () => {
  hidden = new Set(["BLOG_POST:b1", "REVIEW_REPLY:r2"]);
  let r = await run();
  expect(r.items.some((i) => i.kind === "BLOG_POST")).toBe(false);
  expect(r.items.find((i) => i.kind === "REVIEW_REPLY")!.text).toBe("Replied to 2 reviews");
  r = await run({ includeHidden: true });
  expect(r.items.find((i) => i.kind === "BLOG_POST")!.hidden).toBe(true);
  hidden = new Set(["SOCIAL_POST:s1"]);
  r = await run();
  expect(r.items.find((i) => i.kind === "BLOG_POST")!.shares!.map((x) => x.channel)).toEqual(["LinkedIn", "WordPress.com"]);
});

test("shares hide one by one: flagged under includeHidden, still listed when their blog post is hidden", async () => {
  hidden = new Set(["SOCIAL_POST:s2"]);
  let r = await run({ includeHidden: true });
  expect(r.items.find((i) => i.kind === "BLOG_POST")!.shares).toEqual([
    { channel: "Facebook", url: "https://fb/1", refId: "s1" },
    { channel: "LinkedIn", url: null, refId: "s2", hidden: true },
    { channel: "WordPress.com", url: "https://wp/3", refId: "s3" },
  ]);
  hidden = new Set(["BLOG_POST:b1"]);
  r = await run({ includeHidden: true });
  const blog = r.items.find((i) => i.kind === "BLOG_POST")!;
  expect(blog.hidden).toBe(true);
  expect(blog.shares!.map((x) => x.refId)).toEqual(["s1", "s2", "s3"]);
});

test("groupReviews false gives one row per reply with a ref", async () => {
  const { items } = await run({ groupReviews: false });
  const rows = items.filter((i) => i.kind === "REVIEW_REPLY");
  expect(rows).toHaveLength(3);
  expect(rows.every((x) => x.text === "Replied to 1 review" && x.ref?.kind === "REVIEW_REPLY")).toBe(true);
});

test("limit 50 with more, photos module off, tenant scoping", async () => {
  tables.manual = Array.from({ length: 60 }, (_, i) => ({ id: `m${i}`, doneOn: "2026-12-07", title: `t${i}`, url: null }));
  let r = await run();
  expect(r.items).toHaveLength(50);
  expect(r.more).toBe(18);
  photosOn = false;
  tables.manual = [];
  r = await run();
  expect(r.items.some((i) => i.kind === "PHOTO")).toBe(false);
  expect(spies.every((a) => a === "A")).toBe(true);
  expect(spies.length).toBeGreaterThan(0);
  expect((await readWorkDone("B", "c1", "2026-12", { now: NOW })).items).toEqual([]);
});

test("limit and excludeManual: manual rows don't use slots, more counts what is still cut", async () => {
  tables.manual = Array.from({ length: 60 }, (_, i) => ({ id: `m${i}`, doneOn: "2026-12-07", title: `t${i}`, url: null }));
  let r = await run({ excludeManual: true });
  expect(r.items.some((i) => i.kind === "MANUAL")).toBe(false);
  expect(r.more).toBe(0);
  r = await run({ excludeManual: true, groupReviews: false, limit: 5 });
  expect(r.items).toHaveLength(5);
  expect(r.more).toBe(10 - 5); // blog, gbp, 3 replies, 4 fixes, photo
  r = await run({ limit: 500 });
  expect(r.items).toHaveLength(68); // 8 automatic (reviews grouped) + 60 by hand
  expect(r.more).toBe(0);
});

test("queries only published work inside the month, capped at now", async () => {
  await run();
  expect(wheres.blog).toMatchObject({ clientAccountId: "c1", status: { in: ["PUBLISHED", "PARTIAL"] } });
  expect(wheres.blog.publishedAt.gte).toEqual(d("2026-12-01T00:00:00Z"));
  expect(wheres.blog.publishedAt.lt.getTime()).toBe(NOW.getTime() + 1);
  expect(wheres.gbp.status).toBe("PUBLISHED");
  expect(wheres.reply.replyState).toBe("POSTED");
  expect(wheres.fix.status).toBe("DONE");
});

test("manual items dated after now are skipped", async () => {
  tables.manual = [
    { id: "m1", doneOn: "2026-12-20", title: "today", url: null },
    { id: "m2", doneOn: "2026-12-25", title: "later", url: null },
  ];
  const text = (await run()).items.map((i) => i.text);
  expect(text).toContain("today");
  expect(text).not.toContain("later");
});

test("a photo without a caption reads Added a photo", async () => {
  tables.photo = [{ id: "p2", caption: null, wpUrl: null, publishedAt: d("2026-12-06T10:00:00Z") }];
  expect((await run()).items.map((i) => i.text)).toContain("Added a photo");
});

test("includeHidden with grouping: hidden reply is its own flagged row, group count drops", async () => {
  hidden = new Set(["REVIEW_REPLY:r2"]);
  const rows = (await run({ includeHidden: true })).items.filter((i) => i.kind === "REVIEW_REPLY");
  const single = rows.find((i) => i.hidden);
  expect(single).toMatchObject({ ref: { kind: "REVIEW_REPLY", refId: "r2" }, hidden: true });
  expect(rows.find((i) => !i.hidden)).toMatchObject({ text: "Replied to 2 reviews", refs: ["r1", "r3"] });
});

test("readWorkDoneRange returns only items between from and to", async () => {
  const { items } = await readWorkDoneRange("A", "c1", "2026-12-04", "2026-12-06", { now: NOW });
  // The mocked tables don't filter by date: the query window is what limits the automatic items.
  expect(wheres.blog.publishedAt).toEqual({ gte: d("2026-12-04T00:00:00Z"), lt: d("2026-12-07T00:00:00Z") });
  expect(items.length).toBeGreaterThan(0);
  expect(items.some((i) => i.text === "Called the client")).toBe(false);
  await expect(readWorkDoneRange("A", "c1", "2026-12-06", "2026-12-04")).rejects.toThrow();
});
