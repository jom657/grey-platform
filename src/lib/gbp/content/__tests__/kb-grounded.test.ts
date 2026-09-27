jest.mock("@/lib/gbp/content/drafter", () => ({
  draftPostBody: jest.fn().mockResolvedValue("body"),
  POST_STYLE_RULES: "RULES",
  ANGLES: ["service spotlight"],
}));
jest.mock("@/lib/agents/retrieval/rag", () => ({ retrieveContext: jest.fn() }));
jest.mock("@/lib/prisma", () => ({ __esModule: true, default: { client: { findUnique: jest.fn() } } }));

import { kbGroundedProvider } from "@/lib/gbp/content/kb-grounded";
import { retrieveContext } from "@/lib/agents/retrieval/rag";
import { draftPostBody } from "@/lib/gbp/content/drafter";
import prisma from "@/lib/prisma";
import type { PostContext } from "@/lib/gbp/content/types";

const findUnique = (prisma as unknown as { client: { findUnique: jest.Mock } }).client.findUnique;

const ctx = (): PostContext => ({
  config: { clientAccountId: "ca1", postInstructions: null } as unknown as PostContext["config"],
  businessInfo: "biz",
  services: ["svc"],
});

beforeEach(() => jest.clearAllMocks());

it("injects retrieved KB chunks into the prompt", async () => {
  findUnique.mockResolvedValue({ id: "agent-client-1" });
  (retrieveContext as jest.Mock).mockResolvedValue([{ content: "KB_FACT_XYZ", title: "doc", similarity: 0.9 }]);
  const out = await kbGroundedProvider.generate(ctx());
  const prompt = (draftPostBody as jest.Mock).mock.calls.at(-1)![0] as string;
  expect(prompt).toContain("KB_FACT_XYZ");
  expect(retrieveContext).toHaveBeenCalledWith("agent-client-1", expect.any(String), 5);
  expect(out.body).toBe("body");
  expect(kbGroundedProvider.key).toBe("KB_GROUNDED");
});

it("falls back gracefully when no bridged agents client", async () => {
  findUnique.mockResolvedValue(null);
  const out = await kbGroundedProvider.generate(ctx());
  expect(retrieveContext).not.toHaveBeenCalled();
  expect(out.body).toBe("body");
});

it("swallows retrieval errors and still drafts", async () => {
  findUnique.mockResolvedValue({ id: "x" });
  (retrieveContext as jest.Mock).mockRejectedValue(new Error("embed down"));
  const out = await kbGroundedProvider.generate(ctx());
  expect(out.body).toBe("body");
});
