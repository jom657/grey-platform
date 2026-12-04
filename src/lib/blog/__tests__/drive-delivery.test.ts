import sharp from "sharp";

const postUpdate = jest.fn();
const postFind = jest.fn();
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: { blogPost: { findUnique: (...a: unknown[]) => postFind(...a), update: (...a: unknown[]) => postUpdate(...a) } },
}));

const clientDriveRoot = jest.fn();
const ensureFolder = jest.fn();
const uploadReplace = jest.fn();
const renameFolder = jest.fn();
const listChildFiles = jest.fn();
const trashFile = jest.fn();
const downloadFile = jest.fn();
jest.mock("@/lib/blog/video/drive", () => ({
  GOOGLE_DOC: "application/vnd.google-apps.document",
  clientDriveRoot: (...a: unknown[]) => clientDriveRoot(...a),
  ensureFolder: (...a: unknown[]) => ensureFolder(...a),
  uploadReplace: (...a: unknown[]) => uploadReplace(...a),
  renameFolder: (...a: unknown[]) => renameFolder(...a),
  listChildFiles: (...a: unknown[]) => listChildFiles(...a),
  trashFile: (...a: unknown[]) => trashFile(...a),
  downloadFile: (...a: unknown[]) => downloadFile(...a),
}));

import { deliverPostToDrive, driveFolderName, driveDeliveryOn } from "../drive-delivery";
import { OutboundBlockedError } from "@/lib/platform/outbound";

const DOC = "application/vnd.google-apps.document";
let jpeg: Buffer;

function post(over: Record<string, unknown> = {}) {
  return {
    id: "p1",
    clientAccountId: "c1",
    title: "Sulfur smell in well water",
    slug: "sulfur-smell",
    keyword: "sulfur smell",
    metaDescription: "Why well water smells like eggs.",
    html: "<p>Intro</p><p>[media:1]</p><h2>Fix</h2><p>[media:2]</p><p>End</p>",
    media: [
      { n: 1, kind: "photo", driveFileId: "drv-photo", alt: "Technician at the well", caption: null },
      { n: 2, kind: "video", youtubeId: "abcdefghijk", title: "v", caption: null },
    ],
    imageDriveFileId: "drv-feat",
    reviewNotes: null,
    driveFolderId: null,
    driveDocId: null,
    createdAt: new Date("2026-12-04T12:00:00"),
    clientAccount: { businessName: "Eclipse Roofing", agency: { brandName: "Acme Agency" } },
    ...over,
  };
}

const bodyOf = (name: string) => uploadReplace.mock.calls.find((c) => c[1] === name)?.[3] as Buffer | undefined;

beforeAll(async () => {
  jpeg = await sharp({ create: { width: 64, height: 48, channels: 3, background: "#888" } }).jpeg().toBuffer();
});

beforeEach(() => {
  jest.clearAllMocks();
  clientDriveRoot.mockResolvedValue("root1");
  let n = 0;
  ensureFolder.mockImplementation(async (_p: string, name: string) => `folder-${name.replace(/\s+/g, "_")}-${++n}`);
  uploadReplace.mockImplementation(async (_p: string, name: string) => ({ id: `file-${name}`, url: "u" }));
  listChildFiles.mockResolvedValue([]);
  downloadFile.mockResolvedValue(jpeg);
  postUpdate.mockResolvedValue({});
  postFind.mockResolvedValue(post());
});

describe("deliverPostToDrive", () => {
  it("first delivery makes Blogs, the post folder, the files and the Doc", async () => {
    const r = await deliverPostToDrive("p1");
    expect(ensureFolder.mock.calls[0].slice(0, 2)).toEqual(["root1", "Blogs"]);
    expect(ensureFolder.mock.calls[1][1]).toBe("2026-12 Sulfur smell in well water");
    const names = uploadReplace.mock.calls.map((c) => c[1]);
    expect(names).toEqual(expect.arrayContaining(["sulfur-smell.html", "featured.jpg", "image-1.jpg", "Sulfur smell in well water"]));
    expect(names).not.toContain("image-2.jpg");
    const docCall = uploadReplace.mock.calls.find((c) => c[1] === "Sulfur smell in well water")!;
    expect(docCall[5]).toEqual({ convertTo: DOC });
    const folderId = ensureFolder.mock.results[1].value ? await ensureFolder.mock.results[1].value : "";
    expect(postUpdate).toHaveBeenCalledWith({
      where: { id: "p1" },
      data: expect.objectContaining({ driveFolderId: folderId, driveDocId: "file-Sulfur smell in well water", driveError: null, driveDeliveredAt: expect.any(Date) }),
    });
    expect(r).toEqual({ ok: true, folderUrl: `https://drive.google.com/drive/folders/${folderId}` });
  });

  it("the HTML file uses relative images and a plain video link", async () => {
    await deliverPostToDrive("p1");
    const html = bodyOf("sulfur-smell.html")!.toString("utf8");
    expect(html).toContain('src="images/image-1.jpg"');
    expect(html).not.toContain("/api/blog/posts/");
    expect(html).not.toContain("[media:");
    expect(html).toContain("https://www.youtube.com/watch?v=abcdefghijk");
  });

  it("re-delivery renames the folder, updates the Doc in place and trashes a stale .html", async () => {
    postFind.mockResolvedValue(post({ title: "New title", driveFolderId: "F1", driveDocId: "D1" }));
    listChildFiles.mockResolvedValue([
      { id: "old", name: "old-slug.html" },
      { id: "cur", name: "sulfur-smell.html" },
    ]);
    const r = await deliverPostToDrive("p1");
    expect(renameFolder).toHaveBeenCalledWith("F1", "2026-12 New title", { clientAccountId: "c1" });
    expect(ensureFolder.mock.calls.map((c) => c[1])).not.toContain("2026-12 New title");
    const docCall = uploadReplace.mock.calls.find((c) => c[1] === "New title")!;
    expect(docCall[5]).toEqual({ convertTo: DOC, fileId: "D1" });
    expect(trashFile).toHaveBeenCalledTimes(1);
    expect(trashFile).toHaveBeenCalledWith("old", { clientAccountId: "c1" });
    expect(r).toEqual({ ok: true, folderUrl: "https://drive.google.com/drive/folders/F1" });
  });

  it("a video-only post uploads no images", async () => {
    postFind.mockResolvedValue(
      post({ imageDriveFileId: null, html: "<p>Hi</p><p>[media:1]</p>", media: [{ n: 1, kind: "video", youtubeId: "abcdefghijk", title: "v", caption: null }] })
    );
    const r = await deliverPostToDrive("p1");
    expect(r.ok).toBe(true);
    expect(ensureFolder.mock.calls.map((c) => c[1])).not.toContain("images");
    expect(uploadReplace.mock.calls.map((c) => c[1]).some((n) => String(n).endsWith(".jpg"))).toBe(false);
    expect(bodyOf("sulfur-smell.html")!.toString("utf8")).not.toContain("<img");
  });

  it("a failing image is left out with a warning", async () => {
    downloadFile.mockImplementation(async (id: string) => {
      if (id === "drv-photo") throw new Error("gone");
      return jpeg;
    });
    const r = await deliverPostToDrive("p1");
    expect(r.ok).toBe(true);
    expect(r.ok && r.warnings?.length).toBe(1);
    expect(uploadReplace.mock.calls.map((c) => c[1])).not.toContain("image-1.jpg");
    expect(bodyOf("sulfur-smell.html")!.toString("utf8")).not.toContain("<img");
  });

  it("no Drive folder fails with a plain message and stores it", async () => {
    clientDriveRoot.mockResolvedValue(null);
    const msg = "This client has no Drive folder yet. Create it on the client's page first.";
    expect(await deliverPostToDrive("p1")).toEqual({ ok: false, error: msg });
    expect(postUpdate).toHaveBeenCalledWith({ where: { id: "p1" }, data: { driveError: msg } });
  });

  it("a blocked outbound send fails the delivery and marks nothing delivered", async () => {
    uploadReplace.mockRejectedValue(new OutboundBlockedError("drive", "x", "off"));
    const r = await deliverPostToDrive("p1");
    expect(r.ok).toBe(false);
    expect(!r.ok && r.error).toMatch(/off|blocked/i);
    expect(postUpdate.mock.calls.every((c) => !("driveDeliveredAt" in c[0].data))).toBe(true);
  });
});

describe("driveFolderName", () => {
  it("strips slashes and caps the length", () => {
    const n = driveFolderName(`O'Brien's \\ pipes / drains ${"x".repeat(120)}`, new Date("2026-12-04T12:00:00"));
    expect(n).not.toMatch(/[\\/]/);
    expect(n.length).toBeLessThanOrEqual(100);
    expect(n.startsWith("2026-12 ")).toBe(true);
  });
});

describe("driveDeliveryOn", () => {
  it("is on without WordPress or when switched on", () => {
    expect(driveDeliveryOn({ deliverToDrive: false }, false)).toBe(true);
    expect(driveDeliveryOn({ deliverToDrive: false }, true)).toBe(false);
    expect(driveDeliveryOn({ deliverToDrive: true }, true)).toBe(true);
  });
});
