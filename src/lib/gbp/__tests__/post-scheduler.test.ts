jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    gbpAutomationConfig: { findMany: jest.fn(), update: jest.fn().mockResolvedValue({}) },
    gbpPost: { create: jest.fn(), update: jest.fn(), findMany: jest.fn(), updateMany: jest.fn(), updateManyAndReturn: jest.fn() },
    clientAccount: { findUnique: jest.fn() },
  },
}));
jest.mock("@/lib/agencies/features", () => ({ featureClientWhere: jest.fn(() => ({})), featureBlockFor: jest.fn() }));
jest.mock("@/lib/agencies/google", () => ({ locationUsableByClient: jest.fn() }));
jest.mock("@/lib/gbp/oauth", () => ({ isGbpConfigured: jest.fn() }));
jest.mock("@/lib/gbp/content", () => ({ getPostProvider: jest.fn() }));
jest.mock("@/lib/gbp/media", () => ({ pickPostImage: jest.fn() }));
jest.mock("@/lib/gbp/api", () => ({ createLocalPost: jest.fn() }));
jest.mock("@/lib/gbp/notify", () => ({ notifyGbpPost: jest.fn() }));
jest.mock("@/lib/gbp/linkage", () => ({ getClientGbpLocationNames: jest.fn() }));

import { tickGbpPosts, advanceCadence, publishDueGbpPosts } from "@/lib/gbp/post-scheduler";
import { featureBlockFor } from "@/lib/agencies/features";
import { locationUsableByClient } from "@/lib/agencies/google";
import { isGbpConfigured } from "@/lib/gbp/oauth";
import prisma from "@/lib/prisma";
import { getPostProvider } from "@/lib/gbp/content";
import { pickPostImage } from "@/lib/gbp/media";
import { createLocalPost } from "@/lib/gbp/api";
import { notifyGbpPost } from "@/lib/gbp/notify";
import { getClientGbpLocationNames } from "@/lib/gbp/linkage";

const db = prisma as unknown as {
  gbpAutomationConfig: { findMany: jest.Mock; update: jest.Mock };
  gbpPost: { create: jest.Mock; update: jest.Mock; findMany: jest.Mock; updateMany: jest.Mock; updateManyAndReturn: jest.Mock };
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

describe("auto + image", () => {
  const NAME = "accounts/1/locations/2/localPosts/9";
  /** The post as the database holds it when the job takes it. */
  const row = { id: "post1", locationName: "accounts/1/locations/2", body: "Post body", ctaType: "LEARN_MORE", ctaUrl: "https://site.com", imageUrl: "https://img" };
  beforeEach(() => {
    db.gbpAutomationConfig.findMany.mockResolvedValue([baseCfg({ postAutoPublish: true })]);
    db.gbpPost.updateManyAndReturn.mockResolvedValue([row]);
    (createLocalPost as jest.Mock).mockReset().mockResolvedValue(NAME);
  });

  it("takes the post out of the queue, then publishes it", async () => {
    const r = await tickGbpPosts();
    expect(db.gbpPost.updateManyAndReturn).toHaveBeenCalledWith({
      where: { id: "post1", status: "QUEUED" },
      data: { status: "PUBLISHED", publishedAt: expect.any(Date) },
    });
    expect(createLocalPost).toHaveBeenCalledTimes(1);
    expect(db.gbpPost.updateManyAndReturn.mock.invocationCallOrder[0]).toBeLessThan(
      (createLocalPost as jest.Mock).mock.invocationCallOrder[0],
    );
    expect(db.gbpPost.update).toHaveBeenCalledWith({
      where: { id: "post1" },
      data: { googlePostName: NAME, error: null, autoPublished: true },
    });
    expect(notifyGbpPost).toHaveBeenCalledWith(expect.objectContaining({ kind: "published" }));
    expect(r).toMatchObject({ published: 1, failed: 0, queued: 0 });
  });

  it("a post someone approved or discarded first is not sent again", async () => {
    db.gbpPost.updateManyAndReturn.mockResolvedValue([]);
    const r = await tickGbpPosts();
    expect(createLocalPost).not.toHaveBeenCalled();
    expect(db.gbpPost.update).not.toHaveBeenCalled();
    expect(notifyGbpPost).not.toHaveBeenCalled();
    expect(r).toMatchObject({ published: 0, failed: 0, queued: 0 });
  });

  it("sends an edit saved before the post was taken", async () => {
    db.gbpPost.updateManyAndReturn.mockResolvedValue([{ ...row, body: "Edited" }]);
    await tickGbpPosts();
    expect(createLocalPost).toHaveBeenCalledWith(row.locationName, expect.objectContaining({ summary: "Edited" }));
  });

  it("a Google failure goes FAILED and says why", async () => {
    (createLocalPost as jest.Mock).mockRejectedValue(new Error("google 403"));
    const r = await tickGbpPosts();
    expect(db.gbpPost.update).toHaveBeenCalledWith({
      where: { id: "post1" },
      data: { status: "FAILED", publishedAt: null, error: "google 403" },
    });
    expect(notifyGbpPost).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "failed", post: expect.objectContaining({ body: "Post body", error: "google 403" }) }),
    );
    expect(r).toMatchObject({ published: 0, failed: 1 });
  });

  it("a database error after Google accepted the post never marks it FAILED, so it can't be sent again", async () => {
    db.gbpPost.update.mockRejectedValueOnce(new Error("db down"));
    const err = jest.spyOn(console, "error").mockImplementation(() => {});
    await tickGbpPosts();
    expect(db.gbpPost.update.mock.calls.map((c) => c[0].data.status)).not.toContain("FAILED");
    expect(err).toHaveBeenCalledTimes(1);
    err.mockRestore();
  });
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

it("only sweeps clients whose master switch is on: a client switched off gets no posts", async () => {
  db.gbpAutomationConfig.findMany.mockResolvedValue([]);
  await tickGbpPosts();
  expect(db.gbpAutomationConfig.findMany).toHaveBeenCalledWith({
    where: expect.objectContaining({ enabled: true, postsEnabled: true }),
  });
});

it("skips a client whose nextPostAt is in the future", async () => {
  db.gbpAutomationConfig.findMany.mockResolvedValue([baseCfg({ nextPostAt: new Date(Date.now() + 3_600_000) })]);
  const r = await tickGbpPosts();
  expect(db.gbpPost.create).not.toHaveBeenCalled();
  expect(r.ran).toBe(0);
});

describe("publishDueGbpPosts (W3 Task 8)", () => {
  const NOW = new Date("2026-12-20T09:05:00Z");
  const due = (over: Record<string, unknown> = {}) => ({
    id: "s1",
    clientAccountId: "c1",
    status: "SCHEDULED",
    locationName: "accounts/1/locations/2",
    body: "Holiday hours",
    ctaType: "LEARN_MORE",
    ctaUrl: "https://site.com",
    imageUrl: "https://drive.google.com/uc?export=view&id=f1",
    scheduledFor: new Date("2026-12-20T09:00:00Z"),
    ...over,
  });

  beforeEach(() => {
    (featureBlockFor as jest.Mock).mockResolvedValue(null);
    (locationUsableByClient as jest.Mock).mockResolvedValue(true);
    (isGbpConfigured as jest.Mock).mockResolvedValue(true);
    db.clientAccount.findUnique.mockResolvedValue({ status: "ACTIVE" });
    db.gbpPost.updateMany.mockResolvedValue({ count: 1 });
    // The claim hands back the row it took.
    db.gbpPost.updateManyAndReturn.mockImplementation(async ({ where }: { where: { id: string } }) =>
      ((await db.gbpPost.findMany.mock.results[0].value) as { id: string }[]).filter((p) => p.id === where.id),
    );
    db.gbpPost.update.mockResolvedValue({});
  });

  it("sends the post as it is when claimed, so an image changed during the checks isn't lost", async () => {
    db.gbpPost.findMany.mockResolvedValue([due()]);
    db.gbpPost.updateManyAndReturn.mockResolvedValue([due({ imageUrl: "https://img/new" })]);
    (createLocalPost as jest.Mock).mockResolvedValueOnce("accounts/1/locations/2/localPosts/1");
    expect(await publishDueGbpPosts(NOW)).toEqual({ published: 1, failed: 0 });
    expect(createLocalPost).toHaveBeenCalledWith("accounts/1/locations/2", expect.objectContaining({ mediaSourceUrl: "https://img/new" }));
  });

  it("publishDueGbpPosts publishes due SCHEDULED posts", async () => {
    db.gbpPost.findMany.mockResolvedValue([due(), due({ id: "s2", ctaUrl: null, imageUrl: null })]);
    (createLocalPost as jest.Mock).mockResolvedValueOnce("accounts/1/locations/2/localPosts/1").mockResolvedValueOnce("accounts/1/locations/2/localPosts/2");
    expect(await publishDueGbpPosts(NOW)).toEqual({ published: 2, failed: 0 });
    expect(db.gbpPost.findMany).toHaveBeenCalledWith({
      where: { status: "SCHEDULED", scheduledFor: { lte: NOW } },
      orderBy: { scheduledFor: "asc" },
      take: 50,
    });
    expect(db.gbpPost.updateManyAndReturn).toHaveBeenCalledWith({
      where: { id: "s1", status: "SCHEDULED" },
      data: { status: "PUBLISHED", publishedAt: NOW },
    });
    expect(createLocalPost).toHaveBeenNthCalledWith(1, "accounts/1/locations/2", {
      summary: "Holiday hours",
      cta: { actionType: "LEARN_MORE", url: "https://site.com" },
      mediaSourceUrl: "https://drive.google.com/uc?export=view&id=f1",
    });
    expect(createLocalPost).toHaveBeenNthCalledWith(2, "accounts/1/locations/2", { summary: "Holiday hours", cta: null, mediaSourceUrl: null });
    expect(db.gbpPost.update).toHaveBeenCalledWith({ where: { id: "s1" }, data: { googlePostName: "accounts/1/locations/2/localPosts/1", error: null } });
  });

  it("a failed scheduled publish goes FAILED, not back to SCHEDULED", async () => {
    db.gbpPost.findMany.mockResolvedValue([due()]);
    (createLocalPost as jest.Mock).mockRejectedValueOnce(new Error("GBP POST 400: bad media"));
    expect(await publishDueGbpPosts(NOW)).toEqual({ published: 0, failed: 1 });
    expect(db.gbpPost.update).toHaveBeenCalledWith({
      where: { id: "s1" },
      data: { status: "FAILED", publishedAt: null, error: "GBP POST 400: bad media" },
    });
    const statuses = db.gbpPost.update.mock.calls.map((c) => c[0].data.status);
    expect(statuses).not.toContain("SCHEDULED");
    expect(statuses).not.toContain("QUEUED");
  });

  it("a post another tick already claimed is skipped", async () => {
    db.gbpPost.findMany.mockResolvedValue([due()]);
    db.gbpPost.updateManyAndReturn.mockResolvedValue([]);
    expect(await publishDueGbpPosts(NOW)).toEqual({ published: 0, failed: 0 });
    expect(createLocalPost).not.toHaveBeenCalled();
  });

  it("re-checks the feature, the client and the location before publishing; a failed check goes FAILED", async () => {
    db.gbpPost.findMany.mockResolvedValue([
      due({ id: "off", clientAccountId: "cOff" }),
      due({ id: "gone", clientAccountId: "cGone" }),
      due({ id: "unlinked", clientAccountId: "cUnlinked" }),
      due({ id: "nologin", clientAccountId: "cNoLogin" }),
    ]);
    (featureBlockFor as jest.Mock).mockImplementation(async (id: string) => (id === "cOff" ? "Business Profile is off" : null));
    db.clientAccount.findUnique.mockImplementation(async ({ where }: { where: { id: string } }) => ({
      status: where.id === "cGone" ? "CANCELLED" : "ACTIVE",
    }));
    (locationUsableByClient as jest.Mock).mockImplementation(async (id: string) => id !== "cUnlinked");
    (isGbpConfigured as jest.Mock).mockImplementation(async (s: { clientAccountId: string }) => s.clientAccountId !== "cNoLogin");
    expect(await publishDueGbpPosts(NOW)).toEqual({ published: 0, failed: 4 });
    expect(createLocalPost).not.toHaveBeenCalled();
    expect(db.gbpPost.updateMany.mock.calls.map((c) => [c[0].where, c[0].data.status])).toEqual([
      [{ id: "off", status: "SCHEDULED" }, "FAILED"],
      [{ id: "gone", status: "SCHEDULED" }, "FAILED"],
      [{ id: "unlinked", status: "SCHEDULED" }, "FAILED"],
      [{ id: "nologin", status: "SCHEDULED" }, "FAILED"],
    ]);
    for (const c of db.gbpPost.updateMany.mock.calls) expect(typeof c[0].data.error).toBe("string");
  });

  it("one post throwing doesn't stop the rest", async () => {
    db.gbpPost.findMany.mockResolvedValue([due({ id: "bad" }), due({ id: "good" })]);
    (featureBlockFor as jest.Mock).mockRejectedValueOnce(new Error("db down"));
    (createLocalPost as jest.Mock).mockResolvedValueOnce("accounts/1/locations/2/localPosts/3");
    const err = jest.spyOn(console, "error").mockImplementation(() => {});
    expect(await publishDueGbpPosts(NOW)).toEqual({ published: 1, failed: 0 });
    expect(err).toHaveBeenCalledTimes(1);
    err.mockRestore();
  });
});
