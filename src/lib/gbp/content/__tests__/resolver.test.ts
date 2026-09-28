jest.mock("@/lib/gbp/content/drafter", () => ({ draftPostBody: jest.fn(), POST_STYLE_RULES: "R", ANGLES: ["a"] }));
jest.mock("@/lib/agents/retrieval/rag", () => ({ retrieveContext: jest.fn() }));
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: { client: { findUnique: jest.fn() }, gbpReviewRecord: { findFirst: jest.fn() } },
}));

import { getPostProvider } from "@/lib/gbp/content";

it("resolves each strategy to a provider whose key matches", () => {
  expect(getPostProvider("PROFILE_ANGLES").key).toBe("PROFILE_ANGLES");
  expect(getPostProvider("TOPIC_CALENDAR").key).toBe("TOPIC_CALENDAR");
  expect(getPostProvider("SIGNAL_DRIVEN").key).toBe("SIGNAL_DRIVEN");
  expect(getPostProvider("KB_GROUNDED").key).toBe("KB_GROUNDED");
});

it("defaults an unknown strategy to profile-angles", () => {
  expect(getPostProvider("NONSENSE").key).toBe("PROFILE_ANGLES");
});
