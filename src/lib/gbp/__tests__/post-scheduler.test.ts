jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    gbpAutomationConfig: { findMany: jest.fn(), update: jest.fn().mockResolvedValue({}) },
    gbpPost: { create: jest.fn(), update: jest.fn() },
    clientAccount: { findUnique: jest.fn() },
  },
}));
jest.mock("@/lib/gbp/content", () => ({ getPostProvider: jest.fn() }));
jest.mock("@/lib/gbp/media", () => ({ pickPostImage: jest.fn() }));
jest.mock("@/lib/gbp/api", () => ({ createLocalPost: jest.fn() }));
jest.mock("@/lib/gbp/notify", () => ({ notifyGbpPost: jest.fn() }));
jest.mock("@/lib/gbp/linkage", () => ({ getClientGbpLocationNames: jest.fn() }));

import { tickGbpPosts, advanceCadence } from "@/lib/gbp/post-scheduler";
import prisma from "@/lib/prisma";
import { getPostProvider } from "@/lib/gbp/content";
import { pickPostImage } from "@/lib/gbp/media";
import { createLocalPost } from "@/lib/gbp/api";
import { notifyGbpPost } from "@/lib/gbp/notify";
import { getClientGbpLocationNames } from "@/lib/gbp/linkage";

const db = prisma as unknown as {
  gbpAutomationConfig: { findMany: jest.Mock; update: jest.Mock };
  gbpPost: { create: jest.Mock; update: jest.Mock };
  clientAccount: { findUnique: jest.Mock };
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const baseCfg = (over: Record<string, any> = {}) => ({
  id: "cfg1",
  clientAccountId: "c1",
  postsEnabled: true,
  postAutoPublish: false,
  postContentStrategy: "PROFILE_ANGLES",
  postCadence: "WEEKLY",
  nextPostAt: null,
  postCtaType: "LEARN_MORE",
  postCtaUrl: "https://site.com",
  postUsedImageFileIds: null,
  postTopics: null,
  postInstructions: null,
  ...over,
});

beforeEach(() => {
  jest.clearAllMocks();
  (getClientGbpLocationNames as jest.Mock).mockResolvedValue(["accounts/1/locations/2"]);
  (getPostProvider as jest.Mock).mockReturnValue({
    key: "PROFILE_ANGLES",
    generate: jest.fn().mockResolvedValue({ body: "Post body", angle: "seasonal", suggestedCta: null }),
  });
  (pickPostImage as jest.Mock).mockResolvedValue({ driveFileId: "img1", publicUrl: "https://img" });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db.gbpPost.create.mockImplementation(({ data }: any) => Promise.resolve({ id: "post1", ...data }));
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db.gbpPost.update.mockImplementation(({ data }: any) => Promise.resolve({ id: "post1", body: "Post body", ...data }));
  db.clientAccount.findUnique.mockResolvedValue({ aiContext: "biz" });
});

describe("advanceCadence", () => {
  const from = new Date("2026-01-01T00:00:00Z");
  it("weekly +7", () => expect(advanceCadence(from, "WEEKLY").toISOString()).toBe("2026-01-08T00:00:00.000Z"));
  it("twice-weekly +3", () => expect(advanceCadence(from, "TWICE_WEEKLY").toISOString()).toBe("2026-01-04T00:00:00.000Z"));
  it("biweekly +14", () => expect(advanceCadence(from, "BIWEEKLY").toISOString()).toBe("2026-01-15T00:00:00.000Z"));
  it("monthly +1mo", () => expect(advanceCadence(from, "MONTHLY").toISOString()).toBe("2026-02-01T00:00:00.000Z"));
  it("unknown defaults weekly", () => expect(advanceCadence(from, "???").toISOString()).toBe("2026-01-08T00:00:00.000Z"));
});

it("gated: creates a QUEUED post and does not publish", async () => {
  db.gbpAutomationConfig.findMany.mockResolvedValue([baseCfg()]);
  const r = await tickGbpPosts();
  expect(db.gbpPost.create).toHaveBeenCalledWith(
    expect.objectContaining({ data: expect.objectContaining({ status: "QUEUED", body: "Post body" }) })
  );
  expect(createLocalPost).not.toHaveBeenCalled();
  expect(notifyGbpPost).toHaveBeenCalledWith(expect.objectContaining({ kind: "awaitingApproval" }));
  expect(r.queued).toBe(1);
});

it("auto + image: publishes to Google", async () => {
  db.gbpAutomationConfig.findMany.mockResolvedValue([baseCfg({ postAutoPublish: true })]);
  (createLocalPost as jest.Mock).mockResolvedValue("accounts/1/locations/2/localPosts/9");
  const r = await tickGbpPosts();
  expect(createLocalPost).toHaveBeenCalledTimes(1);
  expect(db.gbpPost.update).toHaveBeenCalledWith(
    expect.objectContaining({ data: expect.objectContaining({ status: "PUBLISHED", autoPublished: true }) })
  );
  expect(r.published).toBe(1);
});

it("auto + NO image: falls back to the approval queue (no publish)", async () => {
  db.gbpAutomationConfig.findMany.mockResolvedValue([baseCfg({ postAutoPublish: true })]);
  (pickPostImage as jest.Mock).mockResolvedValue(null);
  const r = await tickGbpPosts();
  expect(createLocalPost).not.toHaveBeenCalled();
  expect(notifyGbpPost).toHaveBeenCalledWith(expect.objectContaining({ kind: "awaitingApproval" }));
  expect(r.queued).toBe(1);
});

it("provider throws: records FAILED and still runs the next client", async () => {
  db.gbpAutomationConfig.findMany.mockResolvedValue([baseCfg(), baseCfg({ id: "cfg2", clientAccountId: "c2" })]);
  (getPostProvider as jest.Mock)
    .mockReturnValueOnce({ key: "X", generate: jest.fn().mockRejectedValue(new Error("no key")) })
    .mockReturnValueOnce({ key: "X", generate: jest.fn().mockResolvedValue({ body: "ok", angle: "a", suggestedCta: null }) });
  const r = await tickGbpPosts();
  expect(db.gbpPost.create).toHaveBeenCalledWith(
    expect.objectContaining({ data: expect.objectContaining({ status: "FAILED" }) })
  );
  expect(r.failed).toBe(1);
  expect(r.queued).toBe(1);
});

it("skips a client whose nextPostAt is in the future", async () => {
  db.gbpAutomationConfig.findMany.mockResolvedValue([baseCfg({ nextPostAt: new Date(Date.now() + 3_600_000) })]);
  const r = await tickGbpPosts();
  expect(db.gbpPost.create).not.toHaveBeenCalled();
  expect(r.ran).toBe(0);
});
