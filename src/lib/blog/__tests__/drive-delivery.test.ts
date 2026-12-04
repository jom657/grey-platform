import sharp from "sharp";

const postUpdate = jest.fn();
const postFind = jest.fn();
const postFindFirst = jest.fn();
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    blogPost: {
      findUnique: (...a: unknown[]) => postFind(...a),
      findFirst: (...a: unknown[]) => postFindFirst(...a),
      update: (...a: unknown[]) => postUpdate(...a),
    },
  },
}));

const clientDriveRoot = jest.fn();
const ensureFolder = jest.fn();
const uploadReplace = jest.fn();
const renameFolder = jest.fn();
const listChildFiles = jest.fn();
const trashFile = jest.fn();
const downloadFile = jest.fn();
const findFolder = jest.fn();
const createFolder = jest.fn();
const getFileMeta = jest.fn();
jest.mock("@/lib/blog/video/drive", () => ({
  GOOGLE_DOC: "application/vnd.google-apps.document",
  clientDriveRoot: (...a: unknown[]) => clientDriveRoot(...a),
  ensureFolder: (...a: unknown[]) => ensureFolder(...a),
  uploadReplace: (...a: unknown[]) => uploadReplace(...a),
  renameFolder: (...a: unknown[]) => renameFolder(...a),
  listChildFiles: (...a: unknown[]) => listChildFiles(...a),
  trashFile: (...a: unknown[]) => trashFile(...a),
  downloadFile: (...a: unknown[]) => downloadFile(...a),
  findFolder: (...a: unknown[]) => findFolder(...a),
  createFolder: (...a: unknown[]) => createFolder(...a),
  getFileMeta: (...a: unknown[]) => getFileMeta(...a),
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
    createdAt: new Date("2026-12-04T12:00:00Z"),
    clientAccount: { businessName: "Eclipse Roofing", agency: { brandName: "Acme Agency" } },
    ...over,
  };
}

const bodyOf = (name: string) => uploadReplace.mock.calls.find((c) => c[1] === name)?.[3] as Buffer | undefined;

beforeAll(async () => {
  jpeg = await sharp({ create: { width: 64, height: 48, channels: 3, background: "#888" } }).jpeg().toBuffer();
});

beforeEach(() => {
  jest.spyOn(console, "error").mockImplementation(() => {});
  jest.clearAllMocks();
  clientDriveRoot.mockResolvedValue("root1");
  let n = 0;
  ensureFolder.mockImplementation(async (_p: string, name: string) => (name === "Blogs" ? "blogs1" : `folder-${name}-${++n}`));
  findFolder.mockResolvedValue(null);
  createFolder.mockImplementation(async () => `new-folder-${++n}`);
  getFileMeta.mockResolvedValue(null);
  postFindFirst.mockResolvedValue(null);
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
    expect(createFolder.mock.calls[0].slice(0, 2)).toEqual(["blogs1", "2026-12 Sulfur smell in well water"]);
    const names = uploadReplace.mock.calls.map((c) => c[1]);
    expect(names).toEqual(expect.arrayContaining(["sulfur-smell.html", "featured.jpg", "image-1.jpg", "Sulfur smell in well water"]));
    expect(names).not.toContain("image-2.jpg");
    const docCall = uploadReplace.mock.calls.find((c) => c[1] === "Sulfur smell in well water")!;
    expect(docCall[5]).toEqual({ convertTo: DOC });
    const folderId = await createFolder.mock.results[0].value;
    expect(postUpdate.mock.calls[0][0].data).toEqual({ driveFolderId: folderId }); // saved before any upload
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

  const validMeta = (parent: string) => ({ id: "x", parents: [parent], trashed: false });
  const folderFiles = (byFolder: Record<string, { id: string; name: string }[]>) =>
    listChildFiles.mockImplementation(async (id: string) => byFolder[id] ?? []);

  it("re-delivery renames a valid folder, updates the Doc in place and trashes a stale .html", async () => {
    postFind.mockResolvedValue(post({ title: "New title", driveFolderId: "F1", driveDocId: "D1" }));
    getFileMeta.mockImplementation(async (id: string) => (id === "F1" || id === "D1" ? validMeta(id === "F1" ? "blogs1" : "F1") : null));
    folderFiles({ F1: [{ id: "old", name: "old-slug.html" }, { id: "cur", name: "sulfur-smell.html" }] });
    const r = await deliverPostToDrive("p1");
    expect(renameFolder).toHaveBeenCalledWith("F1", "2026-12 New title", { clientAccountId: "c1" });
    expect(createFolder).not.toHaveBeenCalled();
    const docCall = uploadReplace.mock.calls.find((c) => c[1] === "New title")!;
    expect(docCall[5]).toEqual({ convertTo: DOC, fileId: "D1" });
    expect(trashFile).toHaveBeenCalledTimes(1);
    expect(trashFile).toHaveBeenCalledWith("old", { clientAccountId: "c1" });
    expect(r).toEqual({ ok: true, folderUrl: "https://drive.google.com/drive/folders/F1" });
  });

  it.each([
    ["trashed", async () => ({ id: "F1", parents: ["blogs1"], trashed: true })],
    ["gone (404)", async () => null],
    ["in another client's folder", async () => ({ id: "F1", parents: ["other-clients-blogs"], trashed: false })],
    ["in an old root", async () => ({ id: "F1", parents: ["old-root"], trashed: false })],
  ])("a stored folder that is %s is dropped and a new one is made", async (_n, meta) => {
    postFind.mockResolvedValue(post({ driveFolderId: "F1" }));
    getFileMeta.mockImplementation(meta);
    const r = await deliverPostToDrive("p1");
    expect(renameFolder).not.toHaveBeenCalled();
    expect(createFolder).toHaveBeenCalledTimes(1);
    const fid = await createFolder.mock.results[0].value;
    expect(r).toEqual({ ok: true, folderUrl: `https://drive.google.com/drive/folders/${fid}` });
    expect(postUpdate.mock.calls[0][0].data).toEqual({ driveFolderId: fid });
  });

  it("never writes into another client's folder stored on this post", async () => {
    postFind.mockResolvedValue(post({ driveFolderId: "Y-folder", driveDocId: "Y-doc" }));
    getFileMeta.mockImplementation(async (id: string) => (id === "Y-folder" ? { id, parents: ["Y-blogs"], trashed: false } : { id, parents: ["Y-folder"], trashed: false }));
    await deliverPostToDrive("p1");
    const ids = [...uploadReplace.mock.calls.map((c) => c[0]), ...renameFolder.mock.calls.map((c) => c[0]), ...trashFile.mock.calls.map((c) => c[0])];
    expect(ids).not.toContain("Y-folder");
    expect(uploadReplace.mock.calls.every((c) => c[5]?.fileId !== "Y-doc")).toBe(true);
  });

  it.each([
    ["404", async () => null],
    ["trashed", async () => ({ id: "D1", parents: ["F1"], trashed: true })],
    ["outside the post folder", async () => ({ id: "D1", parents: ["elsewhere"], trashed: false })],
  ])("a stored Doc id that is %s falls back to a name lookup and create", async (_n, docMeta) => {
    postFind.mockResolvedValue(post({ driveFolderId: "F1", driveDocId: "D1" }));
    getFileMeta.mockImplementation(async (id: string) => (id === "F1" ? validMeta("blogs1") : docMeta()));
    const r = await deliverPostToDrive("p1");
    expect(r.ok).toBe(true);
    const docCall = uploadReplace.mock.calls.find((c) => c[1] === "Sulfur smell in well water")!;
    expect(docCall[5]).toEqual({ convertTo: DOC });
  });

  it("two posts with the same title and month get different folders and B never touches A's files", async () => {
    // A already owns "2026-12 Sulfur..." (found by name); B's lookup must skip it.
    const NAME = "2026-12 Sulfur smell in well water";
    findFolder.mockImplementation(async (_p: string, name: string) => (name === NAME ? "A-folder" : null));
    postFindFirst.mockImplementation(async ({ where }: { where: { driveFolderId: string } }) => (where.driveFolderId === "A-folder" ? { id: "A" } : null));
    postFind.mockResolvedValue(post({ id: "B" }));
    folderFiles({ "A-folder": [{ id: "a-html", name: "sulfur-smell.html" }] });
    const r = await deliverPostToDrive("B");
    expect(createFolder.mock.calls[0].slice(0, 2)).toEqual(["blogs1", `${NAME} (2)`]);
    expect(uploadReplace.mock.calls.every((c) => c[0] !== "A-folder")).toBe(true);
    expect(trashFile).not.toHaveBeenCalled();
    expect(r.ok && r.folderUrl).not.toContain("A-folder");
  });

  it("adopts a same-named folder nobody owns", async () => {
    findFolder.mockImplementation(async (_p: string, name: string) => (name === "2026-12 Sulfur smell in well water" ? "orphan" : null));
    const r = await deliverPostToDrive("p1");
    expect(createFolder).not.toHaveBeenCalled();
    expect(postUpdate.mock.calls[0][0].data).toEqual({ driveFolderId: "orphan" });
    expect(r.ok && r.folderUrl).toContain("orphan");
  });

  it("trashes images that were not uploaded this run", async () => {
    findFolder.mockResolvedValue(null);
    ensureFolder.mockImplementation(async (_p: string, name: string) => (name === "Blogs" ? "blogs1" : "imgs"));
    folderFiles({ imgs: [{ id: "i1", name: "image-1.jpg" }, { id: "i3", name: "image-3.jpg" }, { id: "f", name: "featured.jpg" }] });
    await deliverPostToDrive("p1");
    expect(trashFile).toHaveBeenCalledTimes(1);
    expect(trashFile).toHaveBeenCalledWith("i3", { clientAccountId: "c1" });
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
    expect(postUpdate).toHaveBeenCalledWith({ where: { id: "p1" }, data: { driveError: msg, driveDeliveredAt: null } });
  });

  it("saves the Doc id right after the Doc upload, so a later failure never loses it", async () => {
    postUpdate.mockResolvedValueOnce({}).mockResolvedValueOnce({}).mockRejectedValueOnce(new Error("db down"));
    const r = await deliverPostToDrive("p1");
    expect(r.ok).toBe(false);
    expect(postUpdate.mock.calls[1][0]).toEqual({ where: { id: "p1" }, data: { driveDocId: "file-Sulfur smell in well water" } });
  });

  it("a blocked outbound send fails the delivery and marks nothing delivered", async () => {
    uploadReplace.mockRejectedValue(new OutboundBlockedError("drive", "x", "off"));
    const r = await deliverPostToDrive("p1");
    expect(r.ok).toBe(false);
    expect(!r.ok && r.error).toMatch(/blocked/i);
    expect(!r.ok && r.error).not.toMatch(/at .*\.ts/);
    expect(postUpdate.mock.calls.every((c) => c[0].data.driveDeliveredAt == null)).toBe(true);
  });
});

describe("plain errors", () => {
  const cases: [string, unknown, RegExp][] = [
    ["404", { code: 404, message: "File not found: abc" }, /gone or not visible/],
    ["403", { code: 403, message: "raw forbidden" }, /can't write/],
    ["403 rate limit", { code: 403, errors: [{ reason: "userRateLimitExceeded" }], message: "raw" }, /busy/],
    ["429", { code: 429, message: "raw" }, /busy/],
    ["other", new Error("socket hang up"), /Saving to Drive failed/],
  ];
  it.each(cases)("%s becomes a short sentence", async (_n, err, re) => {
    uploadReplace.mockRejectedValue(Object.assign(new Error((err as Error).message), err as object));
    const r = await deliverPostToDrive("p1");
    expect(!r.ok && r.error).toMatch(re);
    expect(!r.ok && r.error).not.toMatch(/raw|abc|socket/);
  });
});

describe("driveFolderName", () => {
  it("uses the UTC month", () => {
    expect(driveFolderName("T", new Date("2026-12-31T23:30:00Z"))).toBe("2026-12 T");
    expect(driveFolderName("T", new Date("2027-01-01T00:30:00Z"))).toBe("2027-01 T");
  });
  it("strips slashes and caps the length", () => {
    const n = driveFolderName(`O'Brien's \\ pipes / drains ${"x".repeat(120)}`, new Date("2026-12-04T12:00:00Z"));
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
