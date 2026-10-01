jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    blogAutomationConfig: { updateMany: jest.fn(), update: jest.fn() },
    blogPost: { create: jest.fn(), findFirst: jest.fn() },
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
jest.mock("@/lib/blog/channels", () => ({ getConnector: (c: string) => (c === "GBP" ? { channel: "GBP" } : null) }));
jest.mock("@/lib/agents/image-gen", () => ({ generateImage: jest.fn() }));
jest.mock("@/lib/agents/image-gen/drive-storage", () => ({ uploadGeneratedImageToDrive: jest.fn() }));

import prisma from "@/lib/prisma";
import { buildBlogContext } from "@/lib/blog/context";
import { getOrCreateBlogConfig } from "@/lib/blog/config";
import { wpSlugTaken } from "@/lib/wordpress/client";
import { publishBlogPostEverywhere as publishBlogPost } from "@/lib/blog/publish";
import { generateImage } from "@/lib/agents/image-gen";
import { uploadGeneratedImageToDrive } from "@/lib/agents/image-gen/drive-storage";
import { submitBlogPost } from "@/lib/blog/submit";

const db = prisma as unknown as Record<string, Record<string, jest.Mock>>;
const now = new Date("2026-10-05T18:00:00Z");
const para = (n: number) => `<p>${Array.from({ length: n }, (_, i) => `w${i}`).join(" ")}</p>`;
const input = {
  clientAccountId: "cla",
  topicId: "t1",
  keyword: "ac repair tampa",
  title: "AC Repair in Tampa",
  slug: "ac-repair-tampa",
  metaDescription:
    "Is your AC blowing warm air in Tampa? Here are five signs you need repair, what causes each one, and what to do about it next.",
  html:
    `<p><strong>Short answer:</strong> Call a pro.</p><h2>A</h2>${para(450)}` +
    `<p><a href="https://acme.com/a/">a</a> <a href="/b/">b</a></p><h2>B</h2>${para(400)}` +
    `<h2>FAQ</h2><h3>One?</h3><p>x</p><h3>Two?</h3><p>x</p><h3>Three?</h3><p>x</p>`,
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
  photos: [{ driveFileId: "f1", name: "x.jpg" }],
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

it("refuses outside WRITE mode", async () => {
  (buildBlogContext as jest.Mock).mockResolvedValueOnce({ ...ctx, mode: "RESEARCH", topic: null });
  await expect(submitBlogPost(input, now)).rejects.toThrow(/blog_research_submit/);
});

it("claims the due period, stores the post + channels, marks the topic used", async () => {
  const out = await submitBlogPost(input, now);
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
  await expect(submitBlogPost(input, now)).rejects.toThrow(/NOT_DUE/);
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
  await submitBlogPost(input, now);
  expect(db.blogPost.create.mock.calls[0][0].data.slug).toBe("ac-repair-tampa-2");
});

it("restores the due date when storing fails", async () => {
  db.blogPost.create.mockRejectedValue(new Error("db down"));
  await expect(submitBlogPost(input, now)).rejects.toThrow("db down");
  expect(db.blogAutomationConfig.update).toHaveBeenCalledWith({ where: { id: "c1" }, data: { nextDueAt: null } });
});

it("auto-publishes when the client allows it", async () => {
  (buildBlogContext as jest.Mock).mockResolvedValue({ ...ctx, autoPublish: true });
  (publishBlogPost as jest.Mock).mockResolvedValue({ ok: true, status: "PUBLISHED" });
  const out = await submitBlogPost(input, now);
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
  const out = await submitBlogPost(input, now);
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
  await expect(submitBlogPost(input, now)).rejects.toThrow("db down");
  expect(db.blogAutomationConfig.update).toHaveBeenCalledWith({ where: { id: "c1" }, data: { manualRequestedAt: requested } });
});
