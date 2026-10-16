jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    photoCandidate: {
      findMany: jest.fn().mockResolvedValue([]),
      upsert: jest.fn(async ({ create }: { create: { sourceFileId: string } }) => ({ id: `row-${create.sourceFileId}` })),
    },
  },
}));
jest.mock("@/lib/photos/context", () => ({ buildRunContext: jest.fn() }));
jest.mock("@/lib/photos/drive", () => ({
  fetchFullImage: jest.fn().mockResolvedValue(Buffer.from("raw")),
  uploadJpeg: jest.fn(async (_b: Buffer, name: string) => `drive-${name}`),
  listImagesRecursive: jest.fn().mockResolvedValue([]),
}));
jest.mock("@/lib/photos/image", () => ({
  ...jest.requireActual("@/lib/photos/image"),
  optimizeImage: jest.fn().mockResolvedValue(Buffer.from("opt")),
  dHash: jest.fn(),
}));
jest.mock("@/lib/photos/publish", () => ({
  publishPhotoCandidate: jest.fn().mockResolvedValue({ ok: true, status: "PUBLISHED" }),
}));

import prisma from "@/lib/prisma";
import { buildRunContext } from "@/lib/photos/context";
import { fetchFullImage } from "@/lib/photos/drive";
import { dHash } from "@/lib/photos/image";
import { publishPhotoCandidate } from "@/lib/photos/publish";
import { submitPhotoBatch, PhotoSubmitError } from "@/lib/photos/submit";

type Create = Record<string, unknown> & { sourceFileId: string };
const db = prisma as unknown as { photoCandidate: { findMany: jest.Mock; upsert: jest.Mock } };
const creates = (): Create[] => db.photoCandidate.upsert.mock.calls.map(([a]) => a.create as Create);

const ctx = {
  blocked: null,
  clientName: "Rise Up",
  clientSlug: "rise-up",
  services: ["Garage Door Installation"],
  geoPoints: [{ city: "Plano", state: "TX", lat: 33, lng: -96.7 }],
  maxPerRun: 2,
  autoPublish: false,
  photosFolderId: "p",
  optimizedFolderId: "opt",
  gbpLocationName: "loc",
  candidates: [
    { sourceFileId: "a", name: "a.jpg" },
    { sourceFileId: "b", name: "b.jpg" },
    { sourceFileId: "c", name: "c.jpg" },
    { sourceFileId: "d", name: "d.jpg" },
  ],
};
const pick = (id: string, score: number) => ({
  sourceFileId: id,
  score,
  service: "garage door installation",
  city: "plano",
  altText: "Garage Door Installation in Plano, TX | Rise Up",
  caption: "New door.",
  keywords: "garage door, plano",
});

beforeEach(() => {
  jest.clearAllMocks();
  (buildRunContext as jest.Mock).mockResolvedValue(ctx);
});

it("optimizes, names, stores picks as pending; stores held + rejected", async () => {
  (dHash as jest.Mock).mockResolvedValueOnce("ffffffffffffffff").mockResolvedValueOnce("0000000000000000");
  const out = await submitPhotoBatch({
    clientAccountId: "cla",
    picked: [pick("a", 9), pick("b", 8)],
    held: [{ sourceFileId: "c", score: 6 }],
    rejected: [{ sourceFileId: "d", reason: "IDENTIFYING", note: "House number 28 — above the garage" }],
  });
  expect(out.headline).toBe("OK — 2 picked (awaiting approval) · 1 rejected · 1 held");
  expect(creates().find((c) => c.sourceFileId === "a")).toEqual(
    expect.objectContaining({
      status: "PENDING_APPROVAL",
      filename: "rise-up_garage-door-installation_plano-tx_01.jpg",
      optimizedFileId: "drive-rise-up_garage-door-installation_plano-tx_01.jpg",
      service: "Garage Door Installation",
      city: "Plano",
      state: "TX",
      lat: 33,
      lng: -96.7,
    })
  );
  expect(creates().find((c) => c.sourceFileId === "b")?.filename).toBe("rise-up_garage-door-installation_plano-tx_02.jpg");
  expect(creates().find((c) => c.sourceFileId === "c")).toEqual(expect.objectContaining({ status: "HELD", runsHeld: 1 }));
  expect(creates().find((c) => c.sourceFileId === "d")).toEqual(
    expect.objectContaining({ status: "REJECTED_AI", rejectReason: "IDENTIFYING", rejectNote: "House number 28, above the garage" })
  );
  expect(creates().find((c) => c.sourceFileId === "a")?.rejectNote).toBeNull();
  expect(publishPhotoCandidate).not.toHaveBeenCalled();
});

it("demotes an in-run near-duplicate (lower score) to DUPLICATE", async () => {
  (dHash as jest.Mock).mockResolvedValue("ffffffffffffffff");
  const out = await submitPhotoBatch({ clientAccountId: "cla", picked: [pick("a", 9), pick("b", 8)], held: [], rejected: [] });
  expect(out.counts).toEqual(expect.objectContaining({ picked: 1, rejected: 1 }));
  expect(creates().find((c) => c.sourceFileId === "b")).toEqual(
    expect.objectContaining({ status: "REJECTED_AI", rejectReason: "DUPLICATE" })
  );
});

it("auto-publishes when the client allows it", async () => {
  (buildRunContext as jest.Mock).mockResolvedValue({ ...ctx, autoPublish: true });
  (dHash as jest.Mock).mockResolvedValue("ffffffffffffffff");
  const out = await submitPhotoBatch({ clientAccountId: "cla", picked: [pick("a", 9)], held: [], rejected: [] });
  expect(publishPhotoCandidate).toHaveBeenCalledWith("row-a", { auto: true });
  expect(out.headline).toBe("OK — 1 picked (auto-published) · 0 rejected · 0 held");
});

it("rejects unknown services/cities, too many picks, and a blocked context", async () => {
  await expect(
    submitPhotoBatch({ clientAccountId: "cla", picked: [{ ...pick("a", 9), city: "Austin" }], held: [], rejected: [] })
  ).rejects.toThrow(/Plano, TX/);
  await expect(
    submitPhotoBatch({ clientAccountId: "cla", picked: [{ ...pick("a", 9), service: "Roofing" }], held: [], rejected: [] })
  ).rejects.toThrow(PhotoSubmitError);
  await expect(
    submitPhotoBatch({ clientAccountId: "cla", picked: [pick("a", 9), pick("b", 8), pick("c", 7)], held: [], rejected: [] })
  ).rejects.toThrow(/at most 2/);
  (buildRunContext as jest.Mock).mockResolvedValue({ ...ctx, blocked: "No locations" });
  await expect(submitPhotoBatch({ clientAccountId: "cla", picked: [], held: [], rejected: [] })).rejects.toThrow("No locations");
});

it("ignores ids that are not current candidates (idempotent re-submit)", async () => {
  (dHash as jest.Mock).mockResolvedValue("ffffffffffffffff");
  await submitPhotoBatch({
    clientAccountId: "cla",
    picked: [pick("zzz", 9)],
    held: [],
    rejected: [{ sourceFileId: "yyy", reason: "NOT_WORK" }],
  });
  expect(db.photoCandidate.upsert).not.toHaveBeenCalled();
});

it("records a FAILED row when optimizing one photo throws, and keeps going", async () => {
  (fetchFullImage as jest.Mock).mockRejectedValueOnce(new Error("HEIC photo has no Drive rendition yet"));
  (dHash as jest.Mock).mockResolvedValue("0000000000000000");
  const out = await submitPhotoBatch({ clientAccountId: "cla", picked: [pick("a", 9), pick("b", 8)], held: [], rejected: [] });
  expect(out.counts.failed).toBe(1);
  expect(out.headline).toBe("OK — 1 picked (awaiting approval) · 0 rejected · 0 held · 1 failed");
  expect(creates().find((c) => c.sourceFileId === "a")).toEqual(
    expect.objectContaining({ status: "FAILED", error: "HEIC photo has no Drive rendition yet" })
  );
});

it("uses a bare headline when nothing was picked", async () => {
  const out = await submitPhotoBatch({
    clientAccountId: "cla",
    picked: [],
    held: [],
    rejected: [{ sourceFileId: "d", reason: "LOW_QUALITY" }],
  });
  expect(out.headline).toBe("OK — 0 picked · 1 rejected · 0 held");
});
