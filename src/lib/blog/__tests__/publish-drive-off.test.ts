// Real assertOutboundAllowed with OUTBOUND_MODE=off: a Drive publish ends FAILED with the guard's message, no Drive call.
process.env.OUTBOUND_MODE = "off";
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    blogPost: { findUnique: jest.fn(), updateMany: jest.fn(), update: jest.fn().mockResolvedValue({}), findFirst: jest.fn() },
    clientAccount: { findUnique: jest.fn() },
  },
}));
jest.mock("@/lib/blog/config", () => ({ getOrCreateBlogConfig: jest.fn(), getBlogWpCreds: jest.fn() }));
jest.mock("@/lib/platform/client-drive", () => ({ getClientDrive: jest.fn() }));
jest.mock("@/lib/blog/channels", () => ({ getConnector: jest.fn() }));

import prisma from "@/lib/prisma";
import { getClientDrive } from "@/lib/platform/client-drive";
import { OutboundBlockedError } from "@/lib/platform/outbound";
import { publishBlogTargets } from "@/lib/blog/publish";

const db = prisma as unknown as Record<string, Record<string, jest.Mock>>;

it("OUTBOUND_MODE=off: driveError carries the guard message, status FAILED, nothing written", async () => {
  db.blogPost.findUnique.mockResolvedValue({
    id: "b1", clientAccountId: "c1", title: "T", slug: "t", keyword: "k", metaDescription: "m", html: "<p>x</p>",
    media: null, imageDriveFileId: null, reviewNotes: null, driveFolderId: null, driveDocId: null, createdAt: new Date(),
    status: "PENDING_APPROVAL", socialPosts: [], video: null, wpPostId: null, error: null, warning: null, publishedAt: null,
    driveDeliveredAt: null, driveError: null, clientAccount: { businessName: "Acme", agency: { brandName: "A" } },
  });
  db.blogPost.updateMany.mockResolvedValue({ count: 1 });
  db.clientAccount.findUnique.mockResolvedValue({ clientDrive: null, project: { googleDriveFolderId: "root" } });

  expect(await publishBlogTargets("b1", { wordpress: false, channels: [], drive: true })).toEqual({ ok: true, status: "FAILED" });
  const driveErrWrite = db.blogPost.update.mock.calls.find((c) => c[0].data.driveError)?.[0].data;
  expect(driveErrWrite.driveError).toBe(new OutboundBlockedError("drive", "root", "off").message);
  expect(getClientDrive).not.toHaveBeenCalled();
});
