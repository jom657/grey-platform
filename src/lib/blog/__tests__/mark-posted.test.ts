jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: { socialPost: { updateMany: jest.fn() } },
}));

import prisma from "@/lib/prisma";
import { markSocialPosted, unmarkSocialPosted } from "../mark-posted";

const updateMany = prisma.socialPost.updateMany as jest.Mock;

beforeEach(() => jest.clearAllMocks());

test("marks a manual row posted", async () => {
  updateMany.mockResolvedValue({ count: 1 });
  expect(await markSocialPosted("s1", " https://www.linkedin.com/posts/acme-1 ", "u1")).toEqual({ ok: true });
  const arg = updateMany.mock.calls[0][0];
  expect(arg.where).toEqual({ id: "s1", status: "MANUAL" });
  expect(arg.data).toMatchObject({
    status: "PUBLISHED",
    url: "https://www.linkedin.com/posts/acme-1",
    markedPostedById: "u1",
  });
  expect(arg.data.publishedAt).toBeInstanceOf(Date);
  expect(arg.data.markedPostedAt).toBeInstanceOf(Date);
});

test.each(["http://x.com/a", "x.com/a", "not a url", "", "javascript:alert(1)"])("refuses %p", async (url) => {
  expect(await markSocialPosted("s1", url, "u1")).toEqual({ ok: false, error: "Paste the https link to the post" });
  expect(updateMany).not.toHaveBeenCalled();
});

test("refuses a row that isn't manual", async () => {
  updateMany.mockResolvedValue({ count: 0 });
  expect(await markSocialPosted("s1", "https://x.com/a/1", "u1")).toEqual({
    ok: false,
    error: "This channel isn't waiting to be posted by hand",
  });
});

test("unmark restores manual", async () => {
  updateMany.mockResolvedValue({ count: 1 });
  expect(await unmarkSocialPosted("s1")).toEqual({ ok: true });
  expect(updateMany.mock.calls[0][0]).toEqual({
    where: { id: "s1", status: "PUBLISHED", markedPostedById: { not: null } },
    data: { status: "MANUAL", url: null, publishedAt: null, markedPostedById: null, markedPostedAt: null },
  });
});

test("unmark refuses an API-posted row", async () => {
  updateMany.mockResolvedValue({ count: 0 });
  expect(await unmarkSocialPosted("s1")).toEqual({ ok: false, error: "Only links added by hand can be removed" });
});
