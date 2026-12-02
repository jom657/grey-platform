jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: { photoCandidate: { findUnique: jest.fn(), updateMany: jest.fn(), update: jest.fn().mockResolvedValue({}) } },
}));
jest.mock("@/lib/gbp/oauth", () => ({ isGbpConfigured: async () => true, isGbpSetUp: () => true }));
jest.mock("@/lib/gbp/api", () => ({ uploadMedia: jest.fn() }));
jest.mock("@/lib/gbp/media", () => ({ driveDirectUrl: (id: string) => `https://drive/${id}` }));
jest.mock("@/lib/gbp/linkage", () => ({ getClientGbpLocationNames: jest.fn().mockResolvedValue(["loc"]) }));
jest.mock("@/lib/photos/config", () => ({ getOrCreatePhotoConfig: jest.fn(), getWpCreds: jest.fn() }));
jest.mock("@/lib/photos/drive", () => ({ fetchFullImage: jest.fn().mockResolvedValue(Buffer.from("jpg")) }));
jest.mock("@/lib/wordpress/client", () => ({ wpUploadMedia: jest.fn(), wpAddToGallery: jest.fn() }));

import prisma from "@/lib/prisma";
import { uploadMedia } from "@/lib/gbp/api";
import { getOrCreatePhotoConfig, getWpCreds } from "@/lib/photos/config";
import { wpUploadMedia, wpAddToGallery } from "@/lib/wordpress/client";
import { publishPhotoCandidate } from "@/lib/photos/publish";

const db = prisma as unknown as {
  photoCandidate: { findUnique: jest.Mock; updateMany: jest.Mock; update: jest.Mock };
};
const row = {
  id: "p1",
  clientAccountId: "cla",
  status: "PENDING_APPROVAL",
  optimizedFileId: "opt1",
  filename: "a.jpg",
  altText: "Alt",
  caption: "Cap",
  gbpMediaName: null,
  wpMediaId: null,
  publishedAt: null,
};

beforeEach(() => {
  jest.clearAllMocks();
  db.photoCandidate.findUnique.mockResolvedValue(row);
  db.photoCandidate.updateMany.mockResolvedValue({ count: 1 });
  (getOrCreatePhotoConfig as jest.Mock).mockResolvedValue({ wpGalleryPageId: 5 });
});

const lastData = () => db.photoCandidate.update.mock.calls.at(-1)[0].data;

it("publishes to GBP only when WordPress isn't configured", async () => {
  (getWpCreds as jest.Mock).mockReturnValue(null);
  (uploadMedia as jest.Mock).mockResolvedValue("loc/media/1");
  expect(await publishPhotoCandidate("p1", { userId: "u1" })).toEqual({ ok: true, status: "PUBLISHED" });
  expect(uploadMedia).toHaveBeenCalledWith("loc", "https://drive/opt1");
  expect(lastData()).toEqual(
    expect.objectContaining({ status: "PUBLISHED", gbpMediaName: "loc/media/1", decidedByUserId: "u1" })
  );
});

it("is PARTIAL when GBP works but WordPress fails", async () => {
  (getWpCreds as jest.Mock).mockReturnValue({ siteUrl: "https://s", username: "u", appPassword: "p" });
  (uploadMedia as jest.Mock).mockResolvedValue("loc/media/1");
  (wpUploadMedia as jest.Mock).mockRejectedValue(new Error("WordPress 401"));
  expect(await publishPhotoCandidate("p1", {})).toEqual({ ok: true, status: "PARTIAL" });
  expect(lastData()).toEqual(expect.objectContaining({ wpError: "WordPress 401" }));
});

it("keeps media in the library and notes a missing gallery block", async () => {
  (getWpCreds as jest.Mock).mockReturnValue({ siteUrl: "https://s", username: "u", appPassword: "p" });
  (uploadMedia as jest.Mock).mockResolvedValue("loc/media/1");
  (wpUploadMedia as jest.Mock).mockResolvedValue({ id: 7, url: "https://s/a.jpg" });
  (wpAddToGallery as jest.Mock).mockResolvedValue({ ok: false, reason: "No gallery block found on the page" });
  expect(await publishPhotoCandidate("p1", {})).toEqual({ ok: true, status: "PUBLISHED" });
  expect(lastData()).toEqual(
    expect.objectContaining({ wpMediaId: 7, wpUrl: "https://s/a.jpg", wpError: "No gallery block found on the page" })
  );
});

it("is FAILED when both targets fail", async () => {
  (getWpCreds as jest.Mock).mockReturnValue({ siteUrl: "https://s", username: "u", appPassword: "p" });
  (uploadMedia as jest.Mock).mockRejectedValue(new Error("GBP 403"));
  (wpUploadMedia as jest.Mock).mockRejectedValue(new Error("WordPress 401"));
  expect(await publishPhotoCandidate("p1", {})).toEqual({ ok: true, status: "FAILED" });
  expect(lastData().publishedAt).toBeUndefined();
});

it("skips targets already done on retry and refuses when the claim is lost", async () => {
  db.photoCandidate.findUnique.mockResolvedValue({ ...row, status: "PARTIAL", gbpMediaName: "done" });
  (getWpCreds as jest.Mock).mockReturnValue(null);
  await publishPhotoCandidate("p1", {});
  expect(uploadMedia).not.toHaveBeenCalled();

  db.photoCandidate.updateMany.mockResolvedValue({ count: 0 });
  expect(await publishPhotoCandidate("p1", {})).toEqual({ ok: false, error: "Photo is already being published" });
});
