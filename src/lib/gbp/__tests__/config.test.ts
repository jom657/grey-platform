jest.mock("@/lib/agencies/features", () => ({ featureBlockFor: jest.fn().mockResolvedValue(null) }));

import { Prisma } from "@prisma/client";
import { pickGbpConfigPatch, updateGbpConfigWith, GBP_AGENCY_FIELDS, GBP_TEAM_FIELDS, type GbpConfigInput, type GbpDb } from "@/lib/gbp/config";
import { featureBlockFor } from "@/lib/agencies/features";

it("passes through post-automation fields", () => {
  const patch: Partial<GbpConfigInput> = {
    postsEnabled: true,
    postAutoPublish: true,
    postContentStrategy: "SIGNAL_DRIVEN",
    postCadence: "BIWEEKLY",
    postDriveFolderId: "folder1",
    postCtaType: "CALL",
    postCtaUrl: "https://x.com",
    postInstructions: "keep it short",
    postTopics: { topics: ["a"], cursor: 0 },
  };
  const out = pickGbpConfigPatch(patch);
  expect(out).toMatchObject(patch);
});

it("keeps review fields working and drops unknown keys", () => {
  const out = pickGbpConfigPatch({
    enabled: true,
    replyMode: "AUTO_POST",
    postsEnabled: false,
    // @ts-expect-error unknown key must be dropped
    nefarious: "x",
  });
  expect(out.enabled).toBe(true);
  expect(out.replyMode).toBe("AUTO_POST");
  expect(out.postsEnabled).toBe(false);
  expect((out as Record<string, unknown>).nefarious).toBeUndefined();
});

it("never lets the caller set internal bookkeeping fields", () => {
  const out = pickGbpConfigPatch({
    nextPostAt: new Date(),
    postUsedImageFileIds: ["x"],
  } as unknown as Partial<GbpConfigInput>);
  expect((out as Record<string, unknown>).nextPostAt).toBeUndefined();
  expect((out as Record<string, unknown>).postUsedImageFileIds).toBeUndefined();
});

function makeDb(existing: unknown, client: unknown = { id: "c1" }) {
  return {
    gbpPost: { findFirst: jest.fn(), updateMany: jest.fn(), updateManyAndReturn: jest.fn(), update: jest.fn(), create: jest.fn() },
    gbpReviewRecord: { findFirst: jest.fn(), update: jest.fn(), updateMany: jest.fn() },
    clientAccount: { findFirst: jest.fn().mockResolvedValue(client) },
    gbpAutomationConfig: { findFirst: jest.fn().mockResolvedValue(existing), create: jest.fn().mockResolvedValue({}), update: jest.fn().mockResolvedValue({}) },
  } satisfies GbpDb;
}
const updateData = (db: ReturnType<typeof makeDb>) => db.gbpAutomationConfig.update.mock.calls[0][0].data;

describe("updateGbpConfigWith", () => {
  it("drops fields outside the allowed list", async () => {
    const db = makeDb({ id: "x" });
    await updateGbpConfigWith(db, "c1", { replyMode: "AUTO_DRAFT", postDriveFolderId: "x" } as never, GBP_AGENCY_FIELDS);
    expect(updateData(db)).toEqual({ replyMode: "AUTO_DRAFT" });
  });
  it("lets the team field list change the Drive folder", async () => {
    const db = makeDb({ id: "x" });
    await updateGbpConfigWith(db, "c1", { postDriveFolderId: "f1" }, GBP_TEAM_FIELDS);
    expect(updateData(db)).toEqual({ postDriveFolderId: "f1" });
  });
  it("creates the row through db when missing", async () => {
    const db = makeDb(null);
    await updateGbpConfigWith(db, "c1", { enabled: true }, GBP_AGENCY_FIELDS);
    expect(db.gbpAutomationConfig.create).toHaveBeenCalledWith({ data: { clientAccountId: "c1" } });
    expect(updateData(db)).toEqual({ enabled: true });
  });
  it("maps null Json fields to JsonNull", async () => {
    const db = makeDb({ id: "x" });
    await updateGbpConfigWith(db, "c1", { notifyWhatsapp: null, postTopics: null }, GBP_AGENCY_FIELDS);
    expect(updateData(db)).toEqual({ notifyWhatsapp: Prisma.JsonNull, postTopics: Prisma.JsonNull });
  });
  it("refuses when the agency has tool:gbp off", async () => {
    (featureBlockFor as jest.Mock).mockResolvedValueOnce("off");
    const db = makeDb({ id: "x" });
    expect(await updateGbpConfigWith(db, "c1", { enabled: true }, GBP_AGENCY_FIELDS)).toEqual({ error: "off" });
    expect(db.gbpAutomationConfig.update).not.toHaveBeenCalled();
  });
  it("returns Not found without a feature lookup when db can't see the client (another agency)", async () => {
    (featureBlockFor as jest.Mock).mockClear();
    const db = makeDb(null, null);
    expect(await updateGbpConfigWith(db, "other", { enabled: true }, GBP_AGENCY_FIELDS)).toEqual({ error: "Not found" });
    expect(featureBlockFor).not.toHaveBeenCalled();
    expect(db.gbpAutomationConfig.create).not.toHaveBeenCalled();
    expect(db.gbpAutomationConfig.update).not.toHaveBeenCalled();
  });
  it("keeps the agency list free of the Drive folder", () => {
    expect(GBP_AGENCY_FIELDS).not.toContain("postDriveFolderId");
  });
});
