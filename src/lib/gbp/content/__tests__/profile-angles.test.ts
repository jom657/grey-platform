jest.mock("@/lib/gbp/content/drafter", () => ({
  draftPostBody: jest.fn().mockResolvedValue("Fresh gutter guards keep leaves out all season."),
  ANGLES: ["service spotlight", "seasonal tip"],
}));

import { profileAnglesProvider } from "@/lib/gbp/content/profile-angles";
import { draftPostBody } from "@/lib/gbp/content/drafter";
import type { PostContext } from "@/lib/gbp/content/types";

const ctx = (over: Partial<PostContext> = {}): PostContext => ({
  config: { postUsedImageFileIds: null } as unknown as PostContext["config"],
  businessInfo: "Gutter cleaning company in TX",
  services: ["gutter cleaning", "guards"],
  ...over,
});

it("has the PROFILE_ANGLES key", () => {
  expect(profileAnglesProvider.key).toBe("PROFILE_ANGLES");
});

it("drafts a post body and picks an angle", async () => {
  const out = await profileAnglesProvider.generate(ctx());
  expect(out.body).toContain("gutter");
  expect(out.angle).toBeTruthy();
  expect(draftPostBody).toHaveBeenCalledTimes(1);
});

it("passes the business info into the drafter prompt", async () => {
  await profileAnglesProvider.generate(ctx({ businessInfo: "UNIQUE_MARKER_BIZ" }));
  const prompt = (draftPostBody as jest.Mock).mock.calls.at(-1)![0] as string;
  expect(prompt).toContain("UNIQUE_MARKER_BIZ");
});
