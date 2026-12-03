const files = { list: jest.fn(), get: jest.fn(), create: jest.fn(), update: jest.fn() };
const permissions = { create: jest.fn().mockResolvedValue({}) };
// The owner's agency Drive (own login or grey; resolver tested in client-drive.test).
jest.mock("@/lib/platform/client-drive", () => ({
  getClientDrive: jest.fn(async () => ({ account: "agency", drive: { files, permissions }, accountEmail: null, accessToken: async () => "tok" })),
}));
jest.mock("@/lib/photos/image", () => ({ toPreviewJpeg: jest.fn(async (b: Buffer) => b) }));

import { listImagesRecursive, ensureChildFolder, uploadJpeg, fetchPreview } from "@/lib/photos/drive";

beforeEach(() => jest.clearAllMocks());

it("lists images recursively, records folder path, skips the excluded folder", async () => {
  files.list.mockImplementation(async ({ q }: { q: string }) => {
    if (q.includes("'root' in parents"))
      return {
        data: {
          files: [
            { id: "f1", name: "Plano jobs", mimeType: "application/vnd.google-apps.folder" },
            { id: "opt", name: "Optimized Photos", mimeType: "application/vnd.google-apps.folder" },
            { id: "i1", name: "a.jpg", mimeType: "image/jpeg", createdTime: "2026-09-01T00:00:00Z" },
          ],
        },
      };
    if (q.includes("'f1' in parents"))
      return { data: { files: [{ id: "i2", name: "b.heic", mimeType: "image/heif", createdTime: "2026-09-02T00:00:00Z" }] } };
    return { data: { files: [] } };
  });
  const out = await listImagesRecursive("root", "opt", 4, null);
  expect(out.map((f) => [f.id, f.folderPath])).toEqual([["i1", ""], ["i2", "Plano jobs"]]);
  expect(files.list.mock.calls.some(([a]: [{ q: string }]) => a.q.includes("'opt' in parents"))).toBe(false);
});

it("ensureChildFolder reuses an existing folder", async () => {
  files.list.mockResolvedValue({ data: { files: [{ id: "existing" }] } });
  expect(await ensureChildFolder("p", "Optimized Photos", null)).toBe("existing");
  expect(files.create).not.toHaveBeenCalled();
});

it("ensureChildFolder creates when missing", async () => {
  files.list.mockResolvedValue({ data: { files: [] } });
  files.create.mockResolvedValue({ data: { id: "new" } });
  expect(await ensureChildFolder("p", "Optimized Photos", null)).toBe("new");
});

it("uploadJpeg replaces a same-named file and shares it", async () => {
  files.list.mockResolvedValue({ data: { files: [{ id: "old" }] } });
  files.update.mockResolvedValue({ data: { id: "old" } });
  expect(await uploadJpeg(Buffer.from("x"), "a.jpg", "p", null)).toBe("old");
  expect(files.update).toHaveBeenCalled();
  expect(files.create).not.toHaveBeenCalled();
  expect(permissions.create).toHaveBeenCalledWith(expect.objectContaining({ fileId: "old" }));
});

it("fetchPreview uses the thumbnailLink at the requested size", async () => {
  files.get.mockResolvedValue({ data: { thumbnailLink: "https://lh3.googleusercontent.com/abc=s220", mimeType: "image/heif" } });
  const fetchMock = jest.spyOn(global, "fetch").mockResolvedValue(new Response(Buffer.from("img")));
  await fetchPreview("i2", 1024, null);
  expect(fetchMock.mock.calls[0][0]).toBe("https://lh3.googleusercontent.com/abc=s1024");
  fetchMock.mockRestore();
});
