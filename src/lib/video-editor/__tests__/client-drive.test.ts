jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    videoSource: { findFirst: jest.fn(), findMany: jest.fn(), create: jest.fn() },
    videoRun: { updateMany: jest.fn() },
  },
}));
jest.mock("@/lib/google-drive", () => ({ getDriveClient: jest.fn() }));

import prisma from "@/lib/prisma";
import {
  ClientDriveError,
  countDriveCall,
  DRIVE_CALL_CAP,
  isInside,
  listClientFolder,
  pickClientFile,
  searchClientDrive,
  type DriveApi,
  type DriveNode,
} from "@/lib/video-editor/client-drive";

const db = prisma as unknown as Record<string, Record<string, jest.Mock>>;
const FOLDER = "application/vnd.google-apps.folder";

// root ─ Media ─ Johnson job ─ roof.jpg, notes.pdf
//      └ Contracts ─ contract.pdf
// other (another client) ─ secret.jpg
const nodes: Record<string, DriveNode> = {
  root: { id: "root", name: "Smith Roofing", mimeType: FOLDER, parents: ["clients"] },
  media: { id: "media", name: "Media Smith Roofing", mimeType: FOLDER, parents: ["root"] },
  job: { id: "job", name: "Johnson job", mimeType: FOLDER, parents: ["media"] },
  roof: { id: "roof", name: "roof.jpg", mimeType: "image/jpeg", size: "1000", parents: ["job"] },
  clip: { id: "clip", name: "drone.mp4", mimeType: "video/mp4", size: "5000", parents: ["job"] },
  notes: { id: "notes", name: "notes.pdf", mimeType: "application/pdf", size: "10", parents: ["job"] },
  contracts: { id: "contracts", name: "Contracts", mimeType: FOLDER, parents: ["root"] },
  other: { id: "other", name: "Other Client", mimeType: FOLDER, parents: ["clients"] },
  secret: { id: "secret", name: "roof secret.jpg", mimeType: "image/jpeg", size: "10", parents: ["other"] },
};
const fakeApi = (): DriveApi & { searches: string[] } => {
  const searches: string[] = [];
  return {
    searches,
    get: async (id) => {
      if (!nodes[id]) throw new Error("not found");
      return nodes[id];
    },
    children: async (folderId) => Object.values(nodes).filter((n) => n.parents?.includes(folderId)),
    search: async (q) => {
      searches.push(q);
      return Object.values(nodes).filter((n) => n.name.includes("roof"));
    },
  };
};

beforeEach(() => jest.clearAllMocks());

describe("isInside", () => {
  it("is true for the root itself and anything under it, false elsewhere", async () => {
    const api = fakeApi();
    expect(await isInside(api, "root", "root")).toBe(true);
    expect(await isInside(api, "root", "roof")).toBe(true);
    expect(await isInside(api, "root", "secret")).toBe(false);
    expect(await isInside(api, "root", "missing")).toBe(false);
  });
});

describe("listClientFolder", () => {
  it("starts in the client's Media folder and lists only folders and media", async () => {
    const top = await listClientFolder(fakeApi(), "root", null);
    expect(top.folder).toEqual({ id: "media", name: "Media Smith Roofing" });
    expect(top.folders).toEqual([{ id: "job", name: "Johnson job" }]);
    const job = await listClientFolder(fakeApi(), "root", "job");
    expect(job.files.map((f) => [f.id, f.kind])).toEqual([
      ["clip", "VIDEO"],
      ["roof", "IMAGE"],
    ]);
  });

  it("refuses folders outside the client's Drive", async () => {
    await expect(listClientFolder(fakeApi(), "root", "other")).rejects.toThrow(ClientDriveError);
  });
});

describe("searchClientDrive", () => {
  it("searches media by name and keeps only the client's own files", async () => {
    const api = fakeApi();
    const hits = await searchClientDrive(api, "root", "roof");
    expect(hits.map((h) => h.id)).toEqual(["roof"]);
    expect(hits[0].folder).toBe("Johnson job");
    expect(api.searches[0]).toContain("name contains 'roof'");
    expect(api.searches[0]).toContain("mimeType contains 'image/'");
  });

  it("strips quotes so a query can't break out of the Drive search", async () => {
    const api = fakeApi();
    await searchClientDrive(api, "root", "x' or name contains '");
    expect(api.searches[0]).toContain("name contains 'x or name contains'");
    await expect(searchClientDrive(api, "root", " a ")).rejects.toThrow("at least 2 characters");
  });
});

describe("pickClientFile", () => {
  beforeEach(() => {
    db.videoSource.findFirst.mockResolvedValue(null);
    db.videoSource.findMany.mockResolvedValue([]);
    db.videoSource.create.mockImplementation(async ({ data }) => data);
  });

  it("adds a client media file as a source picked by Claude", async () => {
    const r = await pickClientFile(fakeApi(), { projectId: "p1", rootId: "root", fileId: "roof" });
    expect(r).toEqual({ driveFileId: "roof", name: "roof.jpg", kind: "IMAGE", folder: "Johnson job" });
    expect(db.videoSource.create).toHaveBeenCalledWith({
      data: {
        projectId: "p1",
        driveFileId: "roof",
        name: "roof.jpg",
        mimeType: "image/jpeg",
        sizeBytes: BigInt(1000),
        kind: "IMAGE",
        folder: "Johnson job",
        pickedByAgent: true,
      },
    });
  });

  it("returns an existing source without adding it twice", async () => {
    db.videoSource.findFirst.mockResolvedValue({ driveFileId: "roof", name: "roof.jpg", kind: "IMAGE", folder: "Johnson job", included: true });
    await pickClientFile(fakeApi(), { projectId: "p1", rootId: "root", fileId: "roof" });
    expect(db.videoSource.create).not.toHaveBeenCalled();
  });

  it("refuses non-media, files outside the client's Drive, and anything past the caps", async () => {
    const api = fakeApi();
    await expect(pickClientFile(api, { projectId: "p1", rootId: "root", fileId: "notes" })).rejects.toThrow("Only photos, videos and audio");
    await expect(pickClientFile(api, { projectId: "p1", rootId: "root", fileId: "secret" })).rejects.toThrow("outside the client's Drive");
    db.videoSource.findMany.mockResolvedValue(Array.from({ length: 200 }, () => ({ sizeBytes: BigInt(1) })));
    await expect(pickClientFile(api, { projectId: "p1", rootId: "root", fileId: "roof" })).rejects.toThrow("200-file limit");
    db.videoSource.findMany.mockResolvedValue([{ sizeBytes: BigInt(4 * 1024 ** 3 - 500) }]);
    await expect(pickClientFile(api, { projectId: "p1", rootId: "root", fileId: "roof" })).rejects.toThrow("4 GB");
  });
});

describe("countDriveCall", () => {
  it("counts a call only while the run is under the cap", async () => {
    db.videoRun.updateMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 });
    expect(await countDriveCall("r1")).toBe(true);
    expect(await countDriveCall("r1")).toBe(false);
    expect(db.videoRun.updateMany).toHaveBeenCalledWith({
      where: { id: "r1", driveCalls: { lt: DRIVE_CALL_CAP } },
      data: { driveCalls: { increment: 1 } },
    });
  });
});
