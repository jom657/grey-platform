jest.mock("@/lib/gbp/content/drafter", () => ({
  draftPostBody: jest.fn().mockResolvedValue("Post body about the topic."),
  POST_STYLE_RULES: "RULES",
}));

import { topicCalendarProvider, parseTopics } from "@/lib/gbp/content/topic-calendar";
import { draftPostBody } from "@/lib/gbp/content/drafter";
import type { PostContext } from "@/lib/gbp/content/types";

const ctx = (postTopics: unknown): PostContext =>
  ({
    config: { postTopics, postInstructions: null } as unknown as PostContext["config"],
    businessInfo: "biz",
    services: null,
  });

it("pops the topic at cursor and uses it as the angle", async () => {
  const out = await topicCalendarProvider.generate(ctx({ topics: ["A topic", "B topic"], cursor: 1 }));
  expect(out.angle).toBe("B topic");
  const prompt = (draftPostBody as jest.Mock).mock.calls.at(-1)![0] as string;
  expect(prompt).toContain("B topic");
});

it("wraps the cursor past the end", async () => {
  const out = await topicCalendarProvider.generate(ctx({ topics: ["only"], cursor: 5 }));
  expect(out.angle).toBe("only");
});

it("throws when the topic list is empty", async () => {
  await expect(topicCalendarProvider.generate(ctx({ topics: [], cursor: 0 }))).rejects.toThrow(/empty/);
});

it("throws when postTopics is null", async () => {
  await expect(topicCalendarProvider.generate(ctx(null))).rejects.toThrow();
});

it("parseTopics defensively handles junk", () => {
  expect(parseTopics(null)).toEqual({ topics: [], cursor: 0 });
  expect(parseTopics({ topics: ["a", "", 3], cursor: 2 })).toEqual({ topics: ["a"], cursor: 2 });
});
