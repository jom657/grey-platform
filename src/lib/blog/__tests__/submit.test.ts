jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    blogAutomationConfig: { updateMany: jest.fn(), update: jest.fn() },
    blogPost: { create: jest.fn(), findFirst: jest.fn(), findMany: jest.fn(async () => []) },
    blogTopic: { updateMany: jest.fn() },
    clientAccount: { findUnique: jest.fn() },
    systemSettings: { upsert: jest.fn() },
  },
}));
jest.mock("@/lib/agents/security/crypto", () => ({ decryptKey: (s: string) => s, encryptKey: (s: string) => s }));
jest.mock("@/lib/blog/context", () => ({ buildBlogContext: jest.fn() }));
jest.mock("@/lib/blog/config", () => ({
  ...jest.requireActual("@/lib/blog/config"),
  getOrCreateBlogConfig: jest.fn(),
  getBlogWpCreds: jest.fn(() => ({ siteUrl: "https://acme.com", username: "u", appPassword: "p" })),
}));
jest.mock("@/lib/wordpress/client", () => ({ wpSlugTaken: jest.fn() }));
jest.mock("@/lib/blog/publish", () => ({ publishBlogPostEverywhere: jest.fn() }));
// GBP is linked for this client; Facebook has a connector but the client never connected it.
jest.mock("@/lib/blog/channels", () => ({
  getConnector: (c: string) =>
    c === "GBP"
      ? { channel: "GBP", isConnected: async () => true }
      : c === "FACEBOOK"
        ? { channel: "FACEBOOK", isConnected: async () => false }
        : null,
}));
jest.mock("@/lib/agents/image-gen", () => ({ generateImage: jest.fn() }));
jest.mock("@/lib/agents/image-gen/drive-storage", () => ({ uploadGeneratedImageToDrive: jest.fn() }));
jest.mock("@/lib/blog/graphics", () => ({ renderGraphic: jest.fn() }));

import prisma from "@/lib/prisma";
import { buildBlogContext } from "@/lib/blog/context";
import { getOrCreateBlogConfig } from "@/lib/blog/config";
import { wpSlugTaken } from "@/lib/wordpress/client";
import { publishBlogPostEverywhere as publishBlogPost } from "@/lib/blog/publish";
import { generateImage } from "@/lib/agents/image-gen";
import { uploadGeneratedImageToDrive } from "@/lib/agents/image-gen/drive-storage";
import { submitBlogPost } from "@/lib/blog/submit";
import { renderGraphic } from "@/lib/blog/graphics";
import { SULFUR_CTX, SULFUR_DOC } from "./fixtures/sulfur-doc";
import { Prisma } from "@prisma/client";

const db = prisma as unknown as Record<string, Record<string, jest.Mock>>;
const now = new Date("2026-10-05T18:00:00Z");
const para = (n: number) => `<p>${Array.from({ length: n }, (_, i) => `w${i}`).join(" ")}</p>`;
const baseHtml =
  `<p><strong>Short answer:</strong> Call a pro.</p><h2>A</h2>${para(450)}` +
  `<p><a href="https://acme.com/a/">a</a> <a href="/b/">b</a></p><h2>B</h2>${para(400)}` +
  `<h2>FAQ</h2><h3>One?</h3><p>x</p><h3>Two?</h3><p>x</p><h3>Three?</h3><p>x</p>`;
const bodyPhoto = { kind: "photo" as const, driveFileId: "f2", alt: "Technician fixing an AC in Tampa" };
const input = {
  clientAccountId: "cla",
  topicId: "t1",
  keyword: "ac repair tampa",
  title: "AC Repair in Tampa",
  slug: "ac-repair-tampa",
  metaDescription:
    "Is your AC blowing warm air in Tampa? Here are five signs you need repair, what causes each one, and what to do about it next.",
  html: `${baseHtml}<p>[media:1]</p>`,
  media: [bodyPhoto] as never[] | null,
  notes: "Checked /a/.",
  social: { GBP: "New post", FACEBOOK: "Hello neighbors" },
  image: { driveFileId: "f1" } as { driveFileId: string } | { generate: string } | null,
};
const ctx = {
  blocked: null,
  manual: false,
  domain: "acme.com",
  autoPublish: false,
  mode: "WRITE",
  topic: {
    id: "t1",
    source: "RESEARCH",
    topic: "AC repair signs",
    keyword: "ac repair tampa",
    notes: null,
    angle: "problem-solution",
    serpScore: 72,
    currentRank: null,
    paa: [],
    aiOverview: null,
  },
  photos: [
    { driveFileId: "f1", name: "x.jpg", source: "optimized", folder: "" },
    { driveFileId: "f2", name: "job.jpg", source: "client", folder: "2026" },
  ],
  videos: [{ youtubeId: "dQw4w9WgXcQ", title: "How we fix AC", publishedAt: "" }],
  clientName: "Acme Air",
  sitePages: [
    { title: "A", url: "https://acme.com/a/" },
    { title: "B", url: "https://www.acme.com/b/" },
    { title: "Contact", url: "https://acme.com/contact/" },
  ],
  recentPosts: [],
  channels: [
    { channel: "GBP", maxChars: 1500 },
    { channel: "FACEBOOK", maxChars: 3000 },
  ],
};

beforeEach(() => {
  jest.clearAllMocks();
  (buildBlogContext as jest.Mock).mockResolvedValue(ctx);
  (getOrCreateBlogConfig as jest.Mock).mockResolvedValue({ id: "c1", cadence: "MONTHLY", nextDueAt: null });
  db.blogAutomationConfig.updateMany.mockResolvedValue({ count: 1 });
  db.blogPost.findFirst.mockResolvedValue(null);
  (wpSlugTaken as jest.Mock).mockResolvedValue(false);
  db.blogPost.create.mockResolvedValue({ id: "b1" });
});

it("stores in-body media: photo + video as given, graphics rendered to Drive", async () => {
  db.clientAccount.findUnique.mockResolvedValue({ project: { id: "pr1", overview: { brandColors: '["#0e7490"]' } } });
  (renderGraphic as jest.Mock).mockResolvedValue(Buffer.from("jpg"));
  (uploadGeneratedImageToDrive as jest.Mock).mockResolvedValue({ fileId: "g-file" });
  const html = baseHtml.replace("<h2>B</h2>", "<p>[media:1]</p><h2>B</h2><p>[media:2]</p><p>[media:3]</p>");
  await submitBlogPost(
    {
      ...input,
      html,
      media: [
        { kind: "photo", driveFileId: "f2", alt: "Technician fixing an AC in Tampa" },
        { kind: "graphic", template: "checklist", title: "Signs your AC needs repair", items: ["Warm air", "Noise", "Leaks"], alt: "AC warning signs" },
        { kind: "video", youtubeId: "dQw4w9WgXcQ" },
      ],
    },
    now
  );
  expect(renderGraphic).toHaveBeenCalledWith(expect.objectContaining({ template: "checklist" }), { brandHex: "#0e7490", businessName: "Acme Air" });
  const { media } = db.blogPost.create.mock.calls[0][0].data;
  expect(media).toEqual([
    expect.objectContaining({ n: 1, kind: "photo", driveFileId: "f2" }),
    expect.objectContaining({ n: 2, kind: "graphic", driveFileId: "g-file" }),
    expect.objectContaining({ n: 3, kind: "video", youtubeId: "dQw4w9WgXcQ", title: "Video" }),
  ]);
});

it("reports media problems together with draft problems, before claiming the period", async () => {
  await expect(
    submitBlogPost({ ...input, title: "x".repeat(80), media: [{ kind: "photo", driveFileId: "zzz", alt: "Some photo" }] }, now)
  ).rejects.toThrow(/title must be.*media\[1\]\.driveFileId is not one of this client's photos/);
  expect(db.blogAutomationConfig.updateMany).not.toHaveBeenCalled();
});

it("a failed graphic is left out with a warning, never blocking the post", async () => {
  db.clientAccount.findUnique.mockResolvedValue({ project: { id: "pr1", overview: null } });
  (renderGraphic as jest.Mock).mockRejectedValue(new Error("satori boom"));
  const html = baseHtml.replace("<h2>B</h2>", "<p>[media:1]</p><h2>B</h2>");
  const out = await submitBlogPost(
    { ...input, html, media: [{ kind: "graphic", template: "steps", title: "How to reset", items: ["a", "b", "c"], alt: "Reset steps" }] },
    now
  );
  expect(db.blogPost.create.mock.calls[0][0].data.media).toEqual(Prisma.DbNull);
  expect(out.headline).toMatch(/Graphic "How to reset" left out \(satori boom\)/);
});

it("a template post (doc): checks the config, stores it resolved, and derives the semantic html", async () => {
  (buildBlogContext as jest.Mock).mockResolvedValueOnce({
    ...ctx,
    domain: SULFUR_CTX.domain,
    sitePages: SULFUR_CTX.sitePages,
    recentPosts: SULFUR_CTX.recentPosts,
    reviews: [{ ...SULFUR_CTX.reviews[0], date: null }],
  });
  const { html: _drop, ...noHtml } = input;
  void _drop;
  await submitBlogPost(
    { ...noHtml, doc: SULFUR_DOC, media: [{ kind: "photo", driveFileId: "f2", alt: "Tank water heaters side by side" }], image: { driveFileId: "f1" } },
    now
  );
  const data = db.blogPost.create.mock.calls[0][0].data;
  expect(data.doc.resolved.reviews.rev1.name).toBe("Josephine M.");
  expect(data.html).toContain("<p>[media:1]</p>");
  expect(data.html).toContain("<h2>Bottom Line</h2>");
  expect(data.media).toEqual([expect.objectContaining({ n: 1, kind: "photo", driveFileId: "f2" })]);
});

it("a template post with problems reports doc + draft problems together, before claiming", async () => {
  (buildBlogContext as jest.Mock).mockResolvedValueOnce({ ...ctx, ...SULFUR_CTX, reviews: [] });
  await expect(submitBlogPost({ ...input, title: "x".repeat(70), doc: { ...SULFUR_DOC, blocks: [] } }, now)).rejects.toThrow(
    /doc: doc\.blocks is empty.*title must be/
  );
  expect(db.blogAutomationConfig.updateMany).not.toHaveBeenCalled();
});

it("refuses outside WRITE mode", async () => {
  (buildBlogContext as jest.Mock).mockResolvedValueOnce({ ...ctx, mode: "RESEARCH", topic: null });
  await expect(submitBlogPost(input as never, now)).rejects.toThrow(/blog_research_submit/);
});

it("claims the due period, stores the post + channels, marks the topic used", async () => {
  const out = await submitBlogPost(input as never, now);
  expect(db.blogAutomationConfig.updateMany).toHaveBeenCalledWith({
    where: { id: "c1", OR: [{ nextDueAt: null }, { nextDueAt: { lte: now } }] },
    data: { nextDueAt: new Date("2026-11-05T06:00:00.000Z") },
  });
  const created = db.blogPost.create.mock.calls[0][0].data;
  expect(created).toEqual(
    expect.objectContaining({
      clientAccountId: "cla",
      topicId: "t1",
      topicSource: "RESEARCH",
      topic: "AC repair signs",
      imageSource: "PHOTO",
      imageDriveFileId: "f1",
      socialPosts: {
        create: [
          { channel: "GBP", text: "New post", status: "PENDING" },
          { channel: "FACEBOOK", text: "Hello neighbors", status: "MANUAL" },
        ],
      },
    })
  );
  expect(db.blogTopic.updateMany).toHaveBeenCalledWith({ where: { id: "t1", clientAccountId: "cla" }, data: { status: "USED" } });
  expect(publishBlogPost).not.toHaveBeenCalled();
  expect(out.headline).toMatch(/awaiting approval/);
});

it("second submit in the same period is NOT_DUE", async () => {
  db.blogAutomationConfig.updateMany.mockResolvedValue({ count: 0 });
  await expect(submitBlogPost(input as never, now)).rejects.toThrow(/NOT_DUE/);
  expect(db.blogPost.create).not.toHaveBeenCalled();
});

it("validation errors don't consume the due period", async () => {
  await expect(submitBlogPost({ ...input, title: "" }, now)).rejects.toThrow(/title/);
  expect(db.blogAutomationConfig.updateMany).not.toHaveBeenCalled();
});

it("rejects a photo that isn't in the client's folder", async () => {
  await expect(submitBlogPost({ ...input, image: { driveFileId: "nope" } }, now)).rejects.toThrow(/photo/);
});

it("makes the slug unique", async () => {
  (wpSlugTaken as jest.Mock).mockResolvedValueOnce(true).mockResolvedValueOnce(false);
  await submitBlogPost(input as never, now);
  expect(db.blogPost.create.mock.calls[0][0].data.slug).toBe("ac-repair-tampa-2");
});

it("restores the due date when storing fails", async () => {
  db.blogPost.create.mockRejectedValue(new Error("db down"));
  await expect(submitBlogPost(input as never, now)).rejects.toThrow("db down");
  expect(db.blogAutomationConfig.update).toHaveBeenCalledWith({ where: { id: "c1" }, data: { nextDueAt: null } });
});

it("auto-publishes when the client allows it", async () => {
  (buildBlogContext as jest.Mock).mockResolvedValue({ ...ctx, autoPublish: true });
  (publishBlogPost as jest.Mock).mockResolvedValue({ ok: true, status: "PUBLISHED" });
  const out = await submitBlogPost(input as never, now);
  expect(publishBlogPost).toHaveBeenCalledWith("b1", { auto: true });
  expect(out.status).toBe("PUBLISHED");
});

it("generates an AI image when asked, and continues without one if that fails", async () => {
  db.clientAccount.findUnique.mockResolvedValue({ project: { id: "p1" } });
  db.systemSettings.upsert.mockResolvedValue({ defaultImageProvider: "GOOGLE", defaultImageModel: "m" });
  (generateImage as jest.Mock).mockRejectedValue(new Error("quota"));
  await submitBlogPost({ ...input, image: { generate: "a technician fixing an AC unit" } }, now);
  const data = db.blogPost.create.mock.calls[0][0].data;
  expect(data.imageSource).toBeNull();
  expect(data.warning).toMatch(/image/i);
  expect(uploadGeneratedImageToDrive).not.toHaveBeenCalled();
});

it("stores an AI image when generation works", async () => {
  db.clientAccount.findUnique.mockResolvedValue({ project: { id: "p1" } });
  db.systemSettings.upsert.mockResolvedValue({ defaultImageProvider: "GOOGLE", defaultImageModel: "m" });
  (generateImage as jest.Mock).mockResolvedValue({ bytes: Buffer.from("png"), mimeType: "image/png" });
  (uploadGeneratedImageToDrive as jest.Mock).mockResolvedValue({ fileId: "ai1" });
  await submitBlogPost({ ...input, image: { generate: "prompt" } }, now);
  expect(db.blogPost.create.mock.calls[0][0].data).toEqual(
    expect.objectContaining({ imageSource: "AI", imageDriveFileId: "ai1", imagePrompt: "prompt" })
  );
});

it("a manual run consumes its flag, leaves the schedule, and never auto-publishes", async () => {
  (buildBlogContext as jest.Mock).mockResolvedValue({ ...ctx, manual: true, autoPublish: true });
  const requested = new Date(now.getTime() - 60_000);
  (getOrCreateBlogConfig as jest.Mock).mockResolvedValue({ id: "c1", cadence: "MONTHLY", nextDueAt: null, manualRequestedAt: requested });
  const out = await submitBlogPost(input as never, now);
  expect(db.blogAutomationConfig.updateMany).toHaveBeenCalledWith({
    where: { id: "c1", manualRequestedAt: { not: null } },
    data: { manualRequestedAt: null },
  });
  expect(db.blogPost.create.mock.calls[0][0].data.manual).toBe(true);
  expect(publishBlogPost).not.toHaveBeenCalled();
  expect(out.headline).toMatch(/draft/);
});

it("a failed manual store restores the request flag, not the schedule", async () => {
  (buildBlogContext as jest.Mock).mockResolvedValue({ ...ctx, manual: true });
  const requested = new Date(now.getTime() - 60_000);
  (getOrCreateBlogConfig as jest.Mock).mockResolvedValue({ id: "c1", cadence: "MONTHLY", nextDueAt: null, manualRequestedAt: requested });
  db.blogPost.create.mockRejectedValue(new Error("db down"));
  await expect(submitBlogPost(input as never, now)).rejects.toThrow("db down");
  expect(db.blogAutomationConfig.update).toHaveBeenCalledWith({ where: { id: "c1" }, data: { manualRequestedAt: requested } });
});

describe("two images per post", () => {
  it("needs a featured image", async () => {
    await expect(submitBlogPost({ ...input, image: null } as never, now)).rejects.toThrow(/featured image/);
    expect(db.blogAutomationConfig.updateMany).not.toHaveBeenCalled();
  });
  it("needs at least one photo or graphic in the body", async () => {
    await expect(submitBlogPost({ ...input, html: baseHtml, media: [] } as never, now)).rejects.toThrow(/at least one photo or graphic/);
  });
  it("a video alone doesn't count as a body image", async () => {
    await expect(
      submitBlogPost({ ...input, media: [{ kind: "video", youtubeId: "dQw4w9WgXcQ" }] } as never, now)
    ).rejects.toThrow(/at least one photo or graphic/);
  });
});

describe("LOCAL posts", () => {
  const local = {
    area: "Hyde Park",
    service: "Drain Cleaning",
    reusedPair: false,
    requireDataFact: true,
    facts: {
      reviews: [{ id: "r1", name: "Ann B.", text: "Fast drain repair in Hyde Park" }],
      photos: [],
      gscQueries: [{ query: "drain cleaning hyde park", impressions: 20, position: 9 }],
    },
    recentLocalPosts: [],
  };
  const localCtx = { ...ctx, topic: null, postKind: "LOCAL", local, autoPublish: true };
  const facts = [
    { type: "review", ref: "r1", text: "A Hyde Park customer praised the same-day drain repair" },
    { type: "research", text: "Many Hyde Park homes still have original clay sewer lines", sourceUrl: "https://example.org/hp" },
  ];
  const localInput = {
    ...input,
    topicId: undefined,
    keyword: "drain cleaning hyde park",
    title: "Drain Cleaning in Hyde Park",
    slug: "drain-cleaning-hyde-park",
    html: `${baseHtml.replace("<h2>A</h2>", "<h2>Why Hyde Park Drains Clog</h2>")}<p>[media:1]</p>`,
    localFacts: facts,
  };
  beforeEach(() => {
    (buildBlogContext as jest.Mock).mockResolvedValue(localCtx);
    db.blogPost.findMany.mockResolvedValue([{ keyword: "ac repair tampa" }]);
  });

  it("stores a LOCAL post with its area, no topic, facts in the notes, and never auto-publishes", async () => {
    const out = await submitBlogPost(localInput as never, now);
    const data = db.blogPost.create.mock.calls[0][0].data;
    expect(data).toEqual(
      expect.objectContaining({ kind: "LOCAL", localArea: "Hyde Park", topicId: null, topicSource: "AGENT", topic: "Drain Cleaning in Hyde Park" })
    );
    expect(data.reviewNotes).toContain("Checked /a/.");
    expect(data.reviewNotes).toContain("same-day drain repair");
    expect(db.blogTopic.updateMany).not.toHaveBeenCalled();
    expect(publishBlogPost).not.toHaveBeenCalled();
    expect(out.headline).toMatch(/awaiting approval/);
  });

  it("refuses a LOCAL post without local facts, before claiming the period", async () => {
    await expect(submitBlogPost({ ...localInput, localFacts: undefined } as never, now)).rejects.toThrow(/at least 2 local facts/);
    expect(db.blogAutomationConfig.updateMany).not.toHaveBeenCalled();
  });

  it("names a fact ref that isn't in the context", async () => {
    await expect(
      submitBlogPost({ ...localInput, localFacts: [{ ...facts[0], ref: "nope" }, facts[1]] } as never, now)
    ).rejects.toThrow(/nope/);
  });

  it("needs the area in the title and in a section heading", async () => {
    await expect(submitBlogPost({ ...localInput, title: "Drain Cleaning Tips" } as never, now)).rejects.toThrow(
      /area name must be in the title/
    );
    await expect(submitBlogPost({ ...localInput, html: `${baseHtml}<p>[media:1]</p>` } as never, now)).rejects.toThrow(
      /section heading/
    );
  });

  it("refuses a keyword the client already has a post for, unless the pair is being reused", async () => {
    db.blogPost.findMany.mockResolvedValue([{ keyword: "Drain  Cleaning Hyde Park" }]);
    await expect(submitBlogPost(localInput as never, now)).rejects.toThrow(/already has a post for the keyword/);
    (buildBlogContext as jest.Mock).mockResolvedValue({ ...localCtx, local: { ...local, reusedPair: true } });
    await expect(submitBlogPost(localInput as never, now)).resolves.toBeTruthy();
  });

  it("refuses a topicId on a LOCAL post", async () => {
    await expect(submitBlogPost({ ...localInput, topicId: "t1" } as never, now)).rejects.toThrow(/no topicId/);
  });
});

it("a keyword post that replaced a local turn carries the note to the reviewer", async () => {
  (buildBlogContext as jest.Mock).mockResolvedValue({ ...ctx, postKind: "AUTHORITY", localSkippedNote: "Local post skipped: x" });
  await submitBlogPost(input as never, now);
  expect(db.blogPost.create.mock.calls[0][0].data.reviewNotes).toContain("Local post skipped: x");
});

it("says to re-read the context when localFacts arrive but the run is no longer a local post", async () => {
  (buildBlogContext as jest.Mock).mockResolvedValue({ ...ctx, mode: "RESEARCH", topic: null, postKind: null, local: null });
  await expect(
    submitBlogPost({ ...input, topicId: undefined, localFacts: [{ type: "research", text: "x".repeat(20), sourceUrl: "https://a.b" }] } as never, now)
  ).rejects.toThrow(/local plan changed.*call blog_run_context again/);
  expect(db.blogAutomationConfig.updateMany).not.toHaveBeenCalled();
});
