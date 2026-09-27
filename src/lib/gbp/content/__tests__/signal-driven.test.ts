jest.mock("@/lib/gbp/content/drafter", () => ({
  draftPostBody: jest.fn().mockResolvedValue("body"),
  POST_STYLE_RULES: "RULES",
}));
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: { gbpReviewRecord: { findFirst: jest.fn() } },
}));

import { signalDrivenProvider, pickSeasonalNote } from "@/lib/gbp/content/signal-driven";
import { draftPostBody } from "@/lib/gbp/content/drafter";
import prisma from "@/lib/prisma";
import type { PostContext } from "@/lib/gbp/content/types";

const findFirst = (prisma as unknown as { gbpReviewRecord: { findFirst: jest.Mock } }).gbpReviewRecord.findFirst;

const ctx = (over: Partial<PostContext> = {}): PostContext => ({
  config: { clientAccountId: "c1", postInstructions: null } as unknown as PostContext["config"],
  businessInfo: "biz",
  services: ["gutter cleaning"],
  ...over,
});

beforeEach(() => jest.clearAllMocks());

it("pickSeasonalNote returns a non-empty hook for any month", () => {
  for (let m = 0; m < 12; m++) {
    expect(pickSeasonalNote(new Date(Date.UTC(2026, m, 15)))).toBeTruthy();
  }
});

it("prefers a recent high-star review", async () => {
  findFirst.mockResolvedValue({ starRating: 5, comment: "Great job on my gutters" });
  const out = await signalDrivenProvider.generate(ctx());
  expect(out.angle).toBe("review highlight");
  const prompt = (draftPostBody as jest.Mock).mock.calls.at(-1)![0] as string;
  expect(prompt).toContain("Great job on my gutters");
});

it("falls back to services when no review", async () => {
  findFirst.mockResolvedValue(null);
  const out = await signalDrivenProvider.generate(ctx());
  expect(out.angle).toBe("service");
});

it("falls back to seasonal when no review or services", async () => {
  findFirst.mockResolvedValue(null);
  const out = await signalDrivenProvider.generate(ctx({ services: null }));
  expect(out.angle).toBe("seasonal");
});
