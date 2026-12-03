jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    blogVideo: { findUnique: jest.fn(), update: jest.fn() },
    clientAccount: { findUnique: jest.fn() },
  },
}));
jest.mock("@/lib/blog/context", () => ({ blogPhotos: jest.fn() }));
jest.mock("@/lib/blog/video/drive", () => ({
  clientDriveRoot: jest.fn(async () => "root"),
  editedVideosFolders: jest.fn(async () => ({ videos: "ev", thumbnails: "th" })),
  uploadReplace: jest.fn(async (_p: string, name: string) => ({ id: `id-${name}`, url: `https://drive/${name}` })),
}));

import prisma from "@/lib/prisma";
import { buildVideoPrompt, outlineOf, suggestTemplate } from "@/lib/blog/video/prompt";
import { lintVideoMeta, parseVideoMeta, videoFileName } from "@/lib/blog/video/lint";
import { insertVideoBlock, videoBlockHtml } from "@/lib/blog/video/embed";
import { deliverBlogVideo, hashToken, isStale, jobForToken } from "@/lib/blog/video/job";
import { uploadReplace } from "@/lib/blog/video/drive";

const db = prisma as unknown as { blogVideo: Record<string, jest.Mock>; clientAccount: Record<string, jest.Mock> };
beforeEach(() => jest.clearAllMocks());

const goodMeta = parseVideoMeta(
  JSON.stringify({
    title: "3 Signs Your Water Heater Is Failing",
    caption: "Rusty water every morning?\nThat means the tank is corroding.\nCall 480-555-0100 for a free estimate.",
    hashtags: ["#WaterHeaterRepair", "#MesaAZ", "#PlumbingTips"],
    template: "list",
    contentType: "Tip",
    notes: "photos 1, 3, 4",
  })
);

it("suggests a template from the post angle", () => {
  expect(suggestTemplate("problem-solution")).toBe("mistake");
  expect(suggestTemplate("local service")).toBe("montage");
  expect(suggestTemplate("cost guide")).toBe("list");
  expect(suggestTemplate(null)).toBe("list");
});

it("builds the prompt with the outline, job-scoped photo URLs and the upload command", () => {
  const html = "<p><strong>Short answer:</strong> Flush it yearly.</p><h2>Why</h2><h3>Scale?</h3><h2>How</h2>";
  expect(outlineOf(html)).toEqual({ shortAnswer: "Flush it yearly.", headings: ["- Why", "  - Scale?", "- How"] });
  const p = buildVideoPrompt({
    jobId: "job1",
    appUrl: "https://app.magnetos.io/",
    token: "tok",
    template: "list",
    client: { name: "Believe Plumbing", website: "https://believe.com", phone: null, services: ["Water heaters"], areas: ["Mesa"], brandColors: ["#0e7490"] },
    post: { title: "Water Heater Flush", keyword: "water heater flush mesa", angle: "how-to", html },
    photos: [{ driveFileId: "f 1", name: "job.jpg", source: "client", folder: "Jobs" }],
  });
  expect(p).toMatch(/^MagnetOS blog video job job1\./);
  expect(p).toContain("MAGNETOS.md");
  expect(p).toContain("https://app.magnetos.io/api/blog/video-jobs/job1/photos/f%201?t=tok");
  expect(p).toContain('curl -fsS -X POST "https://app.magnetos.io/api/blog/video-jobs/job1/upload?t=tok"');
  expect(p).toContain("Phone: (none: use no phone number at all)");
  expect(p).toContain("TEMPLATE: list (3 Signs / tips list)");
});

it("lints the caption package like shorts_lint", () => {
  expect(lintVideoMeta(goodMeta)).toEqual([]);
  const bad = lintVideoMeta({ ...goodMeta, title: "x".repeat(61), caption: "Great work — see www.a.com", hashtags: ["#FYP"] });
  expect(bad.join(" | ")).toMatch(/61 characters.*em\/en dashes.*needs a CTA.*URL.*1 hashtags.*banned generic hashtags: #FYP/);
  expect(videoFileName('Before/After: "Leak"', "Believe Plumbing", "jpg", true)).toBe("Before After Leak - Believe Plumbing (thumbnail).jpg");
});

it("places the video block after the first section", () => {
  const block = videoBlockHtml({ url: "https://acme.com/v.mp4", posterUrl: "https://acme.com/p.jpg", title: 'Tips "now"' });
  expect(block).toContain('<video controls preload="none" playsinline poster="https://acme.com/p.jpg" src="https://acme.com/v.mp4"');
  expect(block).toContain("<figcaption>Tips &quot;now&quot;</figcaption>");
  expect(insertVideoBlock("<p>a</p><h2>One</h2><p>b</p><h2>Two</h2>", "[V]")).toBe("<p>a</p><h2>One</h2><p>b</p>[V]\n<h2>Two</h2>");
  expect(insertVideoBlock("<p>a</p>", "[V]")).toBe("<p>a</p>\n[V]");
});

it("job links only work with the right token, while rendering, before expiry", async () => {
  const job = { id: "j", status: "RENDERING", tokenHash: hashToken("good"), tokenExpiresAt: new Date(Date.now() + 60_000) };
  db.blogVideo.findUnique.mockResolvedValue(job);
  expect(await jobForToken("j", "good")).toBe(job);
  expect(await jobForToken("j", "bad")).toBeNull();
  expect(await jobForToken("j", null)).toBeNull();
  db.blogVideo.findUnique.mockResolvedValue({ ...job, tokenExpiresAt: new Date(Date.now() - 1) });
  expect(await jobForToken("j", "good")).toBeNull();
  db.blogVideo.findUnique.mockResolvedValue({ ...job, status: "READY" });
  expect(await jobForToken("j", "good")).toBeNull();
  expect(isStale({ status: "READY", startedAt: new Date(0) })).toBe(false);
});

it("counts staleness from when the render actually started, not while queued", () => {
  const ago = (min: number) => new Date(Date.now() - min * 60_000);
  // still queued behind another video (no dequeued frame yet)
  expect(isStale({ status: "RENDERING", startedAt: ago(60), renderStartedAt: null })).toBe(false);
  expect(isStale({ status: "RENDERING", startedAt: ago(240), renderStartedAt: null })).toBe(true);
  // rendering
  expect(isStale({ status: "RENDERING", startedAt: ago(60), renderStartedAt: ago(46) })).toBe(true);
  expect(isStale({ status: "RENDERING", startedAt: ago(120), renderStartedAt: ago(10) })).toBe(false);
});

it("marks the render start and extends the job link on the dequeued frame", async () => {
  const { markRenderStarted } = await import("@/lib/blog/video/job");
  db.blogVideo.update.mockResolvedValue({});
  const before = Date.now();
  await markRenderStarted("j");
  const data = db.blogVideo.update.mock.calls[0][0].data;
  expect(db.blogVideo.update.mock.calls[0][0].where).toEqual({ id: "j" });
  expect(data.renderStartedAt.getTime()).toBeGreaterThanOrEqual(before);
  expect(data.tokenExpiresAt.getTime() - data.renderStartedAt.getTime()).toBe(3 * 60 * 60 * 1000);
});

it("delivers to Edited Videos with the house names and marks the job ready", async () => {
  db.clientAccount.findUnique.mockResolvedValue({ businessName: "Believe Plumbing" });
  const job = { id: "j", clientAccountId: "cla", template: "list" } as never;
  const r = await deliverBlogVideo(job, { video: Buffer.alloc(20_000), thumbnail: Buffer.alloc(2_000) }, goodMeta);
  expect(r).toEqual({ ok: true, driveUrl: "https://drive/3 Signs Your Water Heater Is Failing - Believe Plumbing.mp4" });
  expect(uploadReplace).toHaveBeenCalledWith("ev", "3 Signs Your Water Heater Is Failing - Believe Plumbing.mp4", "video/mp4", expect.any(Buffer), { clientAccountId: expect.any(String) });
  expect(uploadReplace).toHaveBeenCalledWith("th", "3 Signs Your Water Heater Is Failing - Believe Plumbing (thumbnail).jpg", "image/jpeg", expect.any(Buffer), { clientAccountId: expect.any(String) });
  expect(db.blogVideo.update.mock.calls[0][0].data).toMatchObject({ status: "READY", tokenHash: null, hashtags: goodMeta.hashtags });
});

it("refuses an upload with caption problems, without touching Drive", async () => {
  const r = await deliverBlogVideo({ id: "j", clientAccountId: "cla" } as never, { video: Buffer.alloc(20_000), thumbnail: Buffer.alloc(0) }, { ...goodMeta, hashtags: [] });
  expect(r.ok).toBe(false);
  expect(!r.ok && r.problems.join(" | ")).toMatch(/0 hashtags.*thumbnail is missing/);
  expect(uploadReplace).not.toHaveBeenCalled();
});
