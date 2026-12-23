/**
 * @jest-environment node
 */
jest.mock("@/lib/agencies/google", () => ({ locationUsableByClient: jest.fn().mockResolvedValue(true) }));
jest.mock("@/lib/agencies/features", () => ({ featureBlockFor: jest.fn().mockResolvedValue(null) }));
jest.mock("@/lib/prisma", () => ({ __esModule: true, default: { clientAccount: { findUnique: jest.fn() } } }));
jest.mock("@/lib/gbp/oauth", () => ({ isGbpConfigured: jest.fn().mockResolvedValue(true) }));
jest.mock("@/lib/gbp/api", () => ({ createLocalPost: jest.fn() }));
jest.mock("@/lib/gbp/content", () => ({ getPostProvider: jest.fn() }));
jest.mock("@/lib/gbp/media", () => ({ pickPostImage: jest.fn() }));
jest.mock("@/lib/gbp/linkage", () => ({ getClientGbpLocationNames: jest.fn() }));

import { approveGbpPostWith, editGbpPostWith, discardGbpPostWith, createGbpPostFromPayloadWith } from "@/lib/gbp/post-actions";
import { getClientGbpLocationNames } from "@/lib/gbp/linkage";
import { GBP_LOCATION_GONE } from "@/lib/gbp/location-pick";
import { featureBlockFor } from "@/lib/agencies/features";
import { locationUsableByClient } from "@/lib/agencies/google";
import { createLocalPost } from "@/lib/gbp/api";
import type { GbpDb } from "@/lib/gbp/config";

const post = { id: "p1", clientAccountId: "c1", status: "QUEUED", locationName: "accounts/1/locations/2", body: "Hi", ctaType: null, ctaUrl: null, imageUrl: null };

/** One post in memory: filters on `status` and returns copies, like the database does. */
function liveDb(row: Record<string, unknown>) {
  const same = (a: unknown, b: unknown) => (a ? new Date(a as Date).getTime() : null) === (b ? new Date(b as Date).getTime() : null);
  const claim = ({ where, data }: { where: { status: string; scheduledFor?: Date | null }; data: Record<string, unknown> }) =>
    row.status === where.status && (where.scheduledFor === undefined || same(row.scheduledFor, where.scheduledFor))
      ? (Object.assign(row, data), [{ ...row }])
      : [];
  const db = makeDb();
  db.gbpPost.findFirst.mockImplementation(async () => ({ ...row }));
  db.gbpPost.updateMany.mockReset().mockImplementation(async (a) => ({ count: claim(a).length }));
  db.gbpPost.updateManyAndReturn.mockReset().mockImplementation(async (a) => claim(a));
  db.gbpPost.update.mockImplementation(async (a: { data: Record<string, unknown> }) => Object.assign(row, a.data));
  return db;
}

function makeDb(found: unknown = post, claims: number[] = [1, 0]) {
  const updateMany = jest.fn();
  const updateManyAndReturn = jest.fn();
  for (const c of claims) {
    updateMany.mockResolvedValueOnce({ count: c });
    updateManyAndReturn.mockResolvedValueOnce(c ? [found] : []);
  }
  return {
    gbpPost: {
      findFirst: jest.fn().mockResolvedValue(found),
      updateMany,
      updateManyAndReturn,
      update: jest.fn().mockResolvedValue({}),
      create: jest.fn().mockResolvedValue({ id: "new1" }),
    },
    gbpReviewRecord: { findFirst: jest.fn(), update: jest.fn(), updateMany: jest.fn() },
    clientAccount: { findFirst: jest.fn() },
    gbpAutomationConfig: { findFirst: jest.fn(), create: jest.fn(), update: jest.fn() },
  } satisfies GbpDb;
}

beforeEach(() => {
  jest.clearAllMocks();
  (featureBlockFor as jest.Mock).mockResolvedValue(null);
});

it("approves a queued post once; a second approve is refused", async () => {
  const db = makeDb();
  expect(await approveGbpPostWith(db, "p1", "u1")).toEqual({ ok: true });
  db.gbpPost.findFirst.mockResolvedValue({ ...post, status: "PUBLISHED" });
  expect(await approveGbpPostWith(db, "p1", "u1")).toEqual({ ok: false, error: "Already handled" });
  expect(createLocalPost).toHaveBeenCalledTimes(1);
});

it("refuses when the claim is lost to another approval", async () => {
  const db = makeDb(post, [0]);
  expect(await approveGbpPostWith(db, "p1", "u1")).toEqual({ ok: false, error: "Already handled" });
  expect(createLocalPost).not.toHaveBeenCalled();
});

it("sends the copy as it is when claimed, so an edit saved during the checks isn't lost", async () => {
  const db = liveDb({ ...post, body: "Old text" });
  (locationUsableByClient as jest.Mock).mockImplementationOnce(async () => {
    await editGbpPostWith(db, "p1", { body: "New text", ctaType: "BOOK", ctaUrl: "https://example.com/new" });
    return true;
  });
  expect(await approveGbpPostWith(db, "p1", "u1")).toEqual({ ok: true });
  expect(createLocalPost).toHaveBeenCalledTimes(1);
  expect(createLocalPost).toHaveBeenCalledWith(post.locationName, {
    summary: "New text",
    cta: { actionType: "BOOK", url: "https://example.com/new" },
    mediaSourceUrl: null,
  });
});

it.each([
  ["moved to later", null, new Date(Date.now() + 3_600_000)],
  ["cleared", new Date(Date.now() + 3_600_000), null],
])("a schedule %s during the checks is not approved on the old one", async (_name, before, after) => {
  const row = { ...post, scheduledFor: before as Date | null };
  const db = liveDb(row);
  (locationUsableByClient as jest.Mock).mockImplementationOnce(async () => {
    row.scheduledFor = after;
    return true;
  });
  expect((await approveGbpPostWith(db, "p1", "u1")).ok).toBe(false);
  expect(row.status).toBe("QUEUED");
  expect(createLocalPost).not.toHaveBeenCalled();
});

it("a post discarded during the checks is not sent", async () => {
  const db = liveDb({ ...post, status: "QUEUED" });
  (locationUsableByClient as jest.Mock).mockImplementationOnce(async () => {
    await db.gbpPost.update({ data: { status: "DISCARDED" } });
    return true;
  });
  expect(await approveGbpPostWith(db, "p1", "u1")).toEqual({ ok: false, error: "Already handled" });
  expect(createLocalPost).not.toHaveBeenCalled();
});

it("returns Not found when the db can't see the post (another agency)", async () => {
  const db = makeDb(null);
  expect(await approveGbpPostWith(db, "p1", "u1")).toEqual({ ok: false, error: "Not found" });
  expect(await editGbpPostWith(db, "p1", { body: "x" })).toEqual({ ok: false, error: "Not found" });
  expect(await discardGbpPostWith(db, "p1")).toEqual({ ok: false, error: "Not found" });
  expect(db.gbpPost.update).not.toHaveBeenCalled();
});

it("refuses every post write when the client's agency has tool:gbp off", async () => {
  (featureBlockFor as jest.Mock).mockResolvedValue("Agency Designs doesn't have Business Profile turned on");
  const db = makeDb();
  expect((await approveGbpPostWith(db, "p1", "u1")).ok).toBe(false);
  expect((await editGbpPostWith(db, "p1", { body: "x" })).ok).toBe(false);
  expect((await discardGbpPostWith(db, "p1")).ok).toBe(false);
  expect(featureBlockFor).toHaveBeenCalledWith("c1", ["tool:gbp"], "Business Profile");
  expect(db.gbpPost.updateMany).not.toHaveBeenCalled();
  expect(db.gbpPost.update).not.toHaveBeenCalled();
  expect(createLocalPost).not.toHaveBeenCalled();
});

it("edits only the fields given", async () => {
  const db = makeDb(post, [1]);
  expect(await editGbpPostWith(db, "p1", { body: "New" })).toEqual({ ok: true });
  expect(db.gbpPost.updateMany).toHaveBeenCalledWith({ where: { id: "p1", status: "QUEUED" }, data: { body: "New" } });
});

describe("a post that has left the queue is Already handled", () => {
  const { regenerateGbpPostWith } = jest.requireActual("@/lib/gbp/post-actions") as typeof import("@/lib/gbp/post-actions");
  const { getPostProvider } = jest.requireMock("@/lib/gbp/content") as { getPostProvider: jest.Mock };
  const ALREADY = { ok: false, error: "Already handled" };
  const published = { ...post, status: "PUBLISHED" };
  const withConfig = (db: ReturnType<typeof makeDb>) => {
    db.gbpAutomationConfig.findFirst.mockResolvedValue({ clientAccountId: "c1", postContentStrategy: "AI" });
    return db;
  };
  const generate = jest.fn();
  beforeEach(() => {
    generate.mockReset().mockResolvedValue({ body: "Fresh copy", angle: "tips" });
    getPostProvider.mockReturnValue({ generate });
  });

  it("editing a PUBLISHED post changes nothing", async () => {
    const db = makeDb(published, [0]);
    expect(await editGbpPostWith(db, "p1", { body: "x" })).toEqual(ALREADY);
    expect(db.gbpPost.update).not.toHaveBeenCalled();
  });

  it("an edit writes only while the post is still QUEUED", async () => {
    const db = makeDb(post, [0]);
    expect(await editGbpPostWith(db, "p1", { body: "x" })).toEqual(ALREADY);
    expect(db.gbpPost.updateMany).toHaveBeenCalledWith({ where: { id: "p1", status: "QUEUED" }, data: { body: "x" } });
  });

  it("discarding a PUBLISHED post changes nothing; a FAILED one can go", async () => {
    const db = makeDb(published, [0]);
    expect(await discardGbpPostWith(db, "p1")).toEqual(ALREADY);
    expect(db.gbpPost.update).not.toHaveBeenCalled();
    const db2 = makeDb({ ...post, status: "FAILED" }, [1]);
    expect(await discardGbpPostWith(db2, "p1")).toEqual({ ok: true });
    expect(db2.gbpPost.updateMany).toHaveBeenCalledWith({ where: { id: "p1", status: { in: ["QUEUED", "FAILED", "SCHEDULED"] } }, data: { status: "DISCARDED" } });
  });

  it("regenerating a PUBLISHED post is refused before the LLM call", async () => {
    const db = withConfig(makeDb(published, []));
    expect(await regenerateGbpPostWith(db, "p1")).toEqual(ALREADY);
    expect(generate).not.toHaveBeenCalled();
    expect(db.gbpPost.update).not.toHaveBeenCalled();
  });

  it("a post published during the LLM call is not overwritten", async () => {
    const db = withConfig(makeDb(post, [0]));
    expect(await regenerateGbpPostWith(db, "p1")).toEqual(ALREADY);
    expect(generate).toHaveBeenCalled();
    expect(db.gbpPost.update).not.toHaveBeenCalled();
    expect(db.gbpPost.updateMany.mock.calls[0][0].where).toEqual({ id: "p1", status: { in: ["QUEUED", "FAILED"] } });
  });

  it("regenerating a FAILED post still puts it back in the queue", async () => {
    const db = withConfig(makeDb({ ...post, status: "FAILED", imageUrl: "https://x/img.jpg" }, [1]));
    expect(await regenerateGbpPostWith(db, "p1")).toEqual({ ok: true });
    expect(db.gbpPost.updateMany.mock.calls[0][0].data).toMatchObject({ body: "Fresh copy", status: "QUEUED", error: null });
  });
});

describe("agent posts (W3 Task 8)", () => {
  const LOC = "accounts/1/locations/2";
  beforeEach(() => {
    (getClientGbpLocationNames as jest.Mock).mockResolvedValue([LOC, "accounts/1/locations/9"]);
  });

  it("createGbpPostFromPayloadWith creates a QUEUED AGENT post through db", async () => {
    const db = makeDb();
    db.clientAccount.findFirst.mockResolvedValue({ id: "c1" });
    const at = new Date("2026-12-20T09:00:00Z");
    const res = await createGbpPostFromPayloadWith(db, "c1", {
      body: "Winter special",
      ctaType: "BOOK",
      ctaUrl: "https://example.com/book",
      image: { driveFileId: "f1", publicUrl: "https://drive.google.com/uc?export=view&id=f1" },
      scheduledFor: at,
    });
    expect(res).toEqual({ ok: true, postId: "new1" });
    expect(db.clientAccount.findFirst).toHaveBeenCalledWith({ where: { id: "c1" }, select: { id: true } });
    expect(featureBlockFor).toHaveBeenCalledWith("c1", ["tool:gbp"], "Business Profile");
    expect(db.gbpPost.create).toHaveBeenCalledWith({
      data: {
        clientAccountId: "c1",
        locationName: LOC,
        status: "QUEUED",
        body: "Winter special",
        contentStrategy: "AGENT",
        ctaType: "BOOK",
        ctaUrl: "https://example.com/book",
        imageDriveFileId: "f1",
        imageUrl: "https://drive.google.com/uc?export=view&id=f1",
        imageSource: "AGENT",
        scheduledFor: at,
      },
      select: { id: true },
    });
  });

  it("a text-only post has no image source and no schedule", async () => {
    const db = makeDb();
    db.clientAccount.findFirst.mockResolvedValue({ id: "c1" });
    await createGbpPostFromPayloadWith(db, "c1", { body: "Hello" });
    expect(db.gbpPost.create.mock.calls[0][0].data).toMatchObject({
      imageDriveFileId: null,
      imageUrl: null,
      imageSource: null,
      scheduledFor: null,
      ctaType: null,
      ctaUrl: null,
    });
  });

  it("a chosen location id posts to that location", async () => {
    const db = makeDb();
    db.clientAccount.findFirst.mockResolvedValue({ id: "c1" });
    (getClientGbpLocationNames as jest.Mock).mockResolvedValue([LOC, "accounts/1/locations/3"]);
    await createGbpPostFromPayloadWith(db, "c1", { body: "Hello", locationId: "3" });
    expect(db.gbpPost.create.mock.calls[0][0].data.locationName).toBe("accounts/1/locations/3");
  });

  it("a location id no longer linked is refused, nothing made", async () => {
    const db = makeDb();
    db.clientAccount.findFirst.mockResolvedValue({ id: "c1" });
    (getClientGbpLocationNames as jest.Mock).mockResolvedValue([LOC]);
    expect(await createGbpPostFromPayloadWith(db, "c1", { body: "Hello", locationId: "3" })).toEqual({ ok: false, error: GBP_LOCATION_GONE });
    expect(db.gbpPost.create).not.toHaveBeenCalled();
  });

  it("foreign client is Not found", async () => {
    // A tenant db for another agency can't see the client.
    const db = makeDb();
    db.clientAccount.findFirst.mockResolvedValue(null);
    expect(await createGbpPostFromPayloadWith(db, "c1", { body: "Hi" })).toEqual({ ok: false, error: "Not found" });
    expect(getClientGbpLocationNames).not.toHaveBeenCalled();
    expect(db.gbpPost.create).not.toHaveBeenCalled();
  });

  it("tool:gbp off or no location refuses before creating", async () => {
    const db = makeDb();
    db.clientAccount.findFirst.mockResolvedValue({ id: "c1" });
    (featureBlockFor as jest.Mock).mockResolvedValueOnce("Business Profile is off");
    expect(await createGbpPostFromPayloadWith(db, "c1", { body: "Hi" })).toEqual({ ok: false, error: "Business Profile is off" });
    (getClientGbpLocationNames as jest.Mock).mockResolvedValueOnce([]);
    expect(await createGbpPostFromPayloadWith(db, "c1", { body: "Hi" })).toEqual({
      ok: false,
      error: "No Business Profile location is linked to this client.",
    });
    expect(db.gbpPost.create).not.toHaveBeenCalled();
  });

  it("approve with a future schedule claims SCHEDULED and doesn't call Google", async () => {
    const at = new Date(Date.now() + 3_600_000);
    const db = makeDb({ ...post, scheduledFor: at }, [1]);
    expect(await approveGbpPostWith(db, "p1", "u1")).toEqual({ ok: true });
    expect(db.gbpPost.updateMany).toHaveBeenCalledWith({
      where: { id: "p1", status: "QUEUED", scheduledFor: at },
      data: { status: "SCHEDULED", publishedByUserId: "u1" },
    });
    expect(createLocalPost).not.toHaveBeenCalled();
    expect(db.gbpPost.update).not.toHaveBeenCalled();
  });

  it("a scheduled claim lost to another approval is Already handled", async () => {
    const db = makeDb({ ...post, scheduledFor: new Date(Date.now() + 3_600_000) }, [0]);
    expect(await approveGbpPostWith(db, "p1", "u1")).toEqual({ ok: false, error: "Already handled" });
    expect(createLocalPost).not.toHaveBeenCalled();
  });

  it("a schedule that has already passed publishes now", async () => {
    (createLocalPost as jest.Mock).mockResolvedValueOnce("accounts/1/locations/2/localPosts/7");
    const db = makeDb({ ...post, scheduledFor: new Date(Date.now() - 60_000) }, [1]);
    expect(await approveGbpPostWith(db, "p1", "u1")).toEqual({ ok: true });
    expect(db.gbpPost.updateManyAndReturn.mock.calls[0][0].data).toMatchObject({ status: "PUBLISHED", publishedByUserId: "u1" });
    expect(createLocalPost).toHaveBeenCalledTimes(1);
  });

  it("a Google failure on approve still goes back to QUEUED", async () => {
    (createLocalPost as jest.Mock).mockRejectedValueOnce(new Error("GBP POST 500: boom"));
    const db = makeDb(post, [1]);
    expect(await approveGbpPostWith(db, "p1", "u1")).toEqual({ ok: false, error: "GBP POST 500: boom" });
    expect(db.gbpPost.update).toHaveBeenCalledWith({
      where: { id: "p1" },
      data: { status: "QUEUED", publishedByUserId: null, publishedAt: null, error: "GBP POST 500: boom" },
    });
  });

  it("a database error after Google accepted the post never puts it back in the queue", async () => {
    (createLocalPost as jest.Mock).mockResolvedValueOnce("accounts/1/locations/2/localPosts/8");
    const db = makeDb(post, [1]);
    db.gbpPost.update.mockRejectedValueOnce(new Error("db down"));
    await expect(approveGbpPostWith(db, "p1", "u1")).rejects.toThrow("db down");
    expect(db.gbpPost.update).toHaveBeenCalledTimes(1);
    expect(db.gbpPost.update.mock.calls[0][0].data).toEqual({ googlePostName: "accounts/1/locations/2/localPosts/8", error: null });
  });

  it("discard cancels a SCHEDULED post", async () => {
    const db = makeDb({ ...post, status: "SCHEDULED", scheduledFor: new Date(Date.now() + 3_600_000) }, [1]);
    expect(await discardGbpPostWith(db, "p1")).toEqual({ ok: true });
    expect(db.gbpPost.updateMany).toHaveBeenCalledWith({
      where: { id: "p1", status: { in: ["QUEUED", "FAILED", "SCHEDULED"] } },
      data: { status: "DISCARDED" },
    });
    expect(createLocalPost).not.toHaveBeenCalled();
  });
});
