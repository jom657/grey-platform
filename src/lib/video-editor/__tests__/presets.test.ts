jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: { videoPreset: { count: jest.fn(), createMany: jest.fn() } },
}));

import prisma from "@/lib/prisma";
import { ensureSeedPresets, SEED_PRESETS, validatePreset, WORKFLOW_SKILL, WORKFLOWS } from "@/lib/video-editor/presets";

const db = prisma as unknown as { videoPreset: Record<string, jest.Mock> };
beforeEach(() => jest.clearAllMocks());

const good = { name: "Promo", workflow: "make_a_video", aspectRatio: "9:16", targetSeconds: 30, music: true };

it("maps every workflow to a kit skill", () => {
  for (const w of WORKFLOWS) expect(WORKFLOW_SKILL[w]).toMatch(/^[a-z-]+$/);
  expect(WORKFLOW_SKILL.showreel_match).toBe("motion-showreel");
  expect(WORKFLOW_SKILL.website_to_video).toBe("website-to-hyperframes");
});

it("validates presets", () => {
  expect(validatePreset(good)).toMatchObject({ ok: true });
  const bad = validatePreset({ ...good, workflow: "nope" });
  expect(bad.ok).toBe(false);
  if (!bad.ok) expect(bad.problems).toContain("Unknown workflow");
  const ratio = validatePreset({ ...good, aspectRatio: "21:9" });
  expect(ratio.ok).toBe(false);
  if (!ratio.ok) expect(ratio.problems).toContain("Unknown aspect ratio");
  for (const t of [4, 3601]) {
    const r = validatePreset({ ...good, targetSeconds: t });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.problems).toContain("Target length must be 5-3600 seconds");
  }
  expect(validatePreset({ ...good, name: "  " }).ok).toBe(false);
});

it("seeds 9 valid presets only into an empty table", async () => {
  expect(SEED_PRESETS.map((p) => p.name)).toEqual([
    "Promo reel 9:16",
    "Talking-head clean-up 16:9",
    "YouTube full edit 16:9",
    "Long video → 3 shorts",
    "Website → promo video",
    "Blog → Q&A short",
    "Match a reference video",
    "Captions only",
    "Custom",
  ]);
  for (const p of SEED_PRESETS) expect(validatePreset(p)).toMatchObject({ ok: true });
  db.videoPreset.count.mockResolvedValue(3);
  await ensureSeedPresets();
  expect(db.videoPreset.createMany).not.toHaveBeenCalled();
  db.videoPreset.count.mockResolvedValue(0);
  await ensureSeedPresets();
  expect(db.videoPreset.createMany).toHaveBeenCalledTimes(1);
  expect(db.videoPreset.createMany.mock.calls[0][0].data).toHaveLength(9);
});

it("the Q&A preset works from a blog URL alone (website workflow, vertical)", () => {
  const qa = SEED_PRESETS.find((p) => p.name === "Blog → Q&A short")!;
  expect(qa).toMatchObject({ workflow: "website_to_video", aspectRatio: "9:16", targetSeconds: 45 });
  expect(qa.instructions).toMatch(/question/i);
});

it("the Q&A preset builds from the qa-short template and the BRAND section", () => {
  const qa = SEED_PRESETS.find((p) => p.name === "Blog → Q&A short")!;
  expect(qa.instructions).toContain("templates/qa-short");
  expect(qa.instructions).toContain("BRAND");
  expect(qa.instructions).not.toMatch(/brand colors/i); // colours come from BRAND, not the agent's guess
});

it("the Q&A preset asks for the client's own Drive photos", () => {
  const qa = SEED_PRESETS.find((p) => p.name === "Blog → Q&A short")!;
  expect(qa.instructions).toMatch(/client's own job photos from their Drive/);
});
