import { pickGbpConfigPatch, type GbpConfigInput } from "@/lib/gbp/config";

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
