const files: Record<string, { id: string; name: string; mimeType: string; size?: string; parent?: string }> = {};
const get = jest.fn(async ({ fileId }: { fileId: string }) => {
  const f = files[fileId];
  if (!f) throw Object.assign(new Error("File not found"), { code: 404 });
  return { data: f };
});
const list = jest.fn(async ({ q }: { q: string }) => {
  const parent = q.match(/'([^']+)' in parents/)![1];
  return { data: { files: Object.values(files).filter((f) => f.parent === parent) } };
});
const createFolder = jest.fn();
jest.mock("@/lib/google-drive", () => ({
  getDriveClient: () => ({ files: { get, list, create: createFolder } }),
}));
const ensureChildFolder = jest.fn();
jest.mock("@/lib/photos/drive", () => ({ ensureChildFolder: (...a: unknown[]) => ensureChildFolder(...a) }));
const resultsFolder = jest.fn();
jest.mock("@/lib/video-editor/limits", () => ({
  getEditorSettings: async () => ({ enabled: true, cap: 20, driveFolderId: await resultsFolder() }),
}));

import { ensureOutputFolder, resolveDriveLinks } from "@/lib/video-editor/sources";

const FOLDER = "application/vnd.google-apps.folder";
const GB = 1024 ** 3;
const add = (id: string, name: string, mimeType: string, parent: string, size = 1000) =>
  (files[id] = { id, name, mimeType, size: String(size), parent });

beforeEach(() => {
  for (const k of Object.keys(files)) delete files[k];
  jest.clearAllMocks();
  process.env.GMAIL_USER_EMAIL = "agency@x.com";
  delete process.env.VIDEO_EDITOR_DRIVE_ROOT;
  files.root = { id: "root", name: "Job photos", mimeType: FOLDER };
});

it("keeps media, skips other types, and walks one level of subfolders", async () => {
  add("a", "a.jpg", "image/jpeg", "root");
  add("b", "b.HEIC", "image/heic", "root");
  add("c", "c.mp4", "video/mp4", "root");
  add("d", "d.wav", "audio/wav", "root");
  add("e", "e.pdf", "application/pdf", "root");
  add("sub", "Roof", FOLDER, "root");
  add("f", "f.png", "image/png", "sub");
  add("deep", "Deeper", FOLDER, "sub");
  add("g", "g.jpg", "image/jpeg", "deep");
  const r = await resolveDriveLinks(["https://drive.google.com/drive/folders/root"]);
  expect(r.error).toBeUndefined();
  expect(r.firstFolderId).toBe("root");
  expect(r.files.map((f) => [f.name, f.kind, f.folder])).toEqual([
    ["a.jpg", "IMAGE", ""],
    ["b.HEIC", "IMAGE", ""],
    ["c.mp4", "VIDEO", ""],
    ["d.wav", "AUDIO", ""],
    ["f.png", "IMAGE", "Roof"],
  ]);
  expect(r.skipped).toEqual([{ name: "e.pdf", reason: "unsupported type" }]);
});

it("skips files over the per-file and total limits", async () => {
  add("big", "big.mp4", "video/mp4", "root", 3 * GB);
  add("x", "x.mp4", "video/mp4", "root", 1.9 * GB);
  add("y", "y.mp4", "video/mp4", "root", 1.9 * GB);
  add("z", "z.mp4", "video/mp4", "root", 1.9 * GB);
  const r = await resolveDriveLinks(["https://drive.google.com/drive/folders/root"]);
  expect(r.files.map((f) => f.name)).toEqual(["x.mp4", "y.mp4"]);
  expect(r.skipped).toEqual([
    { name: "big.mp4", reason: "over the per-file limit" },
    { name: "z.mp4", reason: "over the total size limit" },
  ]);
});

it("caps the number of files", async () => {
  process.env.VIDEO_EDITOR_MAX_FILES = "2";
  for (const n of [1, 2, 3]) add(`i${n}`, `${n}.jpg`, "image/jpeg", "root");
  const r = await resolveDriveLinks(["https://drive.google.com/drive/folders/root"]);
  delete process.env.VIDEO_EDITOR_MAX_FILES;
  expect(r.files).toHaveLength(2);
  expect(r.skipped).toEqual([{ name: "3.jpg", reason: "over the 2-file limit" }]);
});

it("asks to share a folder the agency account can't read", async () => {
  const r = await resolveDriveLinks(["https://drive.google.com/drive/folders/missing"]);
  expect(r.error).toBe("Share this folder with agency@x.com");
  expect(r.files).toEqual([]);
});

it("accepts single file links", async () => {
  files.abc = { id: "abc", name: "clip.mov", mimeType: "video/quicktime", size: "5000" };
  const r = await resolveDriveLinks(["https://drive.google.com/file/d/abc/view?usp=sharing"]);
  expect(r.files.map((f) => f.driveFileId)).toEqual(["abc"]);
  expect(r.firstFolderId).toBeNull();
  const r2 = await resolveDriveLinks(["https://drive.google.com/open?id=abc"]);
  expect(r2.files).toHaveLength(1);
});

it("rejects links that aren't Drive links", async () => {
  const r = await resolveDriveLinks(["https://example.com/x"]);
  expect(r.error).toBe("Not a Google Drive link: https://example.com/x");
});

describe("ensureOutputFolder", () => {
  it("creates a fresh folder per project in the admin's results folder, even for a reused title", async () => {
    resultsFolder.mockResolvedValue("results");
    createFolder.mockResolvedValueOnce({ data: { id: "proj" } }).mockResolvedValueOnce({ data: { id: "proj-b" } });
    expect(await ensureOutputFolder("Roof promo")).toBe("proj");
    expect(await ensureOutputFolder("Roof promo")).toBe("proj-b");
    expect(createFolder.mock.calls[0][0].requestBody).toEqual({
      name: "Roof promo",
      mimeType: "application/vnd.google-apps.folder",
      parents: ["results"],
    });
    expect(ensureChildFolder).not.toHaveBeenCalled(); // never writes into source folders
  });

  it("falls back to VIDEO_EDITOR_DRIVE_ROOT when no results folder is set", async () => {
    resultsFolder.mockResolvedValue(null);
    process.env.VIDEO_EDITOR_DRIVE_ROOT = "fallback";
    createFolder.mockResolvedValueOnce({ data: { id: "proj2" } });
    expect(await ensureOutputFolder("Roof promo")).toBe("proj2");
    expect(createFolder.mock.calls[0][0].requestBody.parents).toEqual(["fallback"]);
  });

  it("asks an admin to set the results folder when there is none", async () => {
    resultsFolder.mockResolvedValue(null);
    await expect(ensureOutputFolder("T")).rejects.toThrow("Set a results folder in Video editor → Settings");
  });
});
