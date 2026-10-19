jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: { photoCandidate: { findUnique: jest.fn(), update: jest.fn(), findMany: jest.fn().mockResolvedValue([]) } },
}));
jest.mock("@/lib/photos/context", () => ({ buildRunContext: jest.fn() }));
jest.mock("@/lib/photos/drive", () => ({
  fetchFullImage: jest.fn().mockResolvedValue(Buffer.from("raw")),
  uploadJpeg: jest.fn(async (_b: Buffer, name: string) => `drive-${name}`),
  listImagesRecursive: jest.fn().mockResolvedValue([{ name: "rise-up_garage-door-repair_plano-tx_01.jpg" }]),
}));
jest.mock("@/lib/photos/image", () => ({
  optimizeImage: jest.fn().mockResolvedValue(Buffer.from("opt")),
  dHash: jest.fn().mockResolvedValue("abcd"),
}));
jest.mock("@/lib/photos/publish", () => ({ publishPhotoCandidate: jest.fn().mockResolvedValue({ ok: true, status: "PUBLISHED" }) }));

import prisma from "@/lib/prisma";
import { buildRunContext } from "@/lib/photos/context";
import { optimizeImage } from "@/lib/photos/image";
import { publishPhotoCandidate } from "@/lib/photos/publish";
import { approveRejectedPhoto } from "@/lib/photos/override";

const db = prisma as unknown as { photoCandidate: { findUnique: jest.Mock; update: jest.Mock } };
const input = { service: "garage door repair", city: "plano", altText: "New spring — on a garage door in Plano", caption: "", keywords: "" };

beforeEach(() => {
  jest.clearAllMocks();
  db.photoCandidate.findUnique.mockResolvedValue({
    id: "p1", clientAccountId: "cla", sourceFileId: "src", status: "REJECTED_AI",
    rejectReason: "IDENTIFYING", rejectNote: "house number 28", notes: null,
  });
  (buildRunContext as jest.Mock).mockResolvedValue({
    blocked: null, clientSlug: "rise-up", services: ["Garage Door Repair"],
    geoPoints: [{ city: "Plano", state: "TX", lat: 33, lng: -96.7 }],
    optimizedFolderId: "opt", gbpLocationName: "loc",
  });
});

it("processes a rejected photo like a pick, notes the override, then publishes", async () => {
  const res = await approveRejectedPhoto("p1", input, "u1");
  expect(res).toEqual({ ok: true, status: "PUBLISHED" });
  expect(optimizeImage).toHaveBeenCalledWith(Buffer.from("raw"), { lat: 33, lng: -96.7 });
  const data = db.photoCandidate.update.mock.calls[0][0].data;
  expect(data).toMatchObject({
    status: "PENDING_APPROVAL",
    rejectReason: null,
    rejectNote: null,
    service: "Garage Door Repair",
    city: "Plano",
    filename: "rise-up_garage-door-repair_plano-tx_02.jpg", // continues after the existing _01
    optimizedFileId: "drive-rise-up_garage-door-repair_plano-tx_02.jpg",
    altText: "New spring, on a garage door in Plano",
    decidedByUserId: "u1",
  });
  expect(data.notes).toBe("Approved anyway by the team; AI rejected it (customer detail: house number 28).");
  expect(publishPhotoCandidate).toHaveBeenCalledWith("p1", { userId: "u1" });
});

it("only works on rejected photos", async () => {
  db.photoCandidate.findUnique.mockResolvedValue({ id: "p1", status: "PENDING_APPROVAL" });
  await expect(approveRejectedPhoto("p1", input, "u1")).rejects.toThrow(/Only rejected/);
});

it("needs a listed service and city, and alt text", async () => {
  await expect(approveRejectedPhoto("p1", { ...input, service: "Roofing" }, "u1")).rejects.toThrow(/services/);
  await expect(approveRejectedPhoto("p1", { ...input, city: "Austin" }, "u1")).rejects.toThrow(/locations/);
  await expect(approveRejectedPhoto("p1", { ...input, altText: "  " }, "u1")).rejects.toThrow(/alt text/);
  expect(db.photoCandidate.update).not.toHaveBeenCalled();
});

it("refuses when the client can't publish (e.g. no GBP linked)", async () => {
  (buildRunContext as jest.Mock).mockResolvedValue({ blocked: "No GBP location linked to this client (Tools → GBP)" });
  await expect(approveRejectedPhoto("p1", input, "u1")).rejects.toThrow(/No GBP/);
});
