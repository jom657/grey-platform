jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/lib/auth", () => ({ auth: jest.fn() }));
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    project: { findFirst: jest.fn() },
    blogPost: { findFirst: jest.fn(), updateMany: jest.fn(), update: jest.fn(), findUnique: jest.fn() },
    blogAutomationConfig: { findUnique: jest.fn() },
    blogKeywordResearch: { findFirst: jest.fn(), updateMany: jest.fn() },
  },
}));
jest.mock("@/lib/blog/config", () => ({ getBlogWpCreds: (c: { wpAppPasswordEnc?: string | null }) => (c.wpAppPasswordEnc ? {} : null) }));
jest.mock("@/lib/blog/content-feature", () => ({ contentFeatureBlock: jest.fn().mockResolvedValue(null) }));
jest.mock("@/lib/blog/publish", () => ({ publishBlogTargets: jest.fn() }));
jest.mock("@/lib/blog/research/approve", () => ({ approveResearch: jest.fn() }));
jest.mock("@/lib/blog/notify", () => ({ notifyTeamOfClientDecision: jest.fn() }));

import prisma from "@/lib/prisma";
import { auth } from "@/lib/auth";
import { contentFeatureBlock } from "@/lib/blog/content-feature";
import { publishBlogTargets } from "@/lib/blog/publish";
import { approveResearch } from "@/lib/blog/research/approve";
import { clientDecideBlogPost, clientApproveKeywords, clientRejectKeywords } from "@/actions/blog-client";

const db = prisma as unknown as Record<string, Record<string, jest.Mock>>;
const project = { id: "p1", clientAccountId: "cla", clientAccount: { businessName: "Acme", status: "ACTIVE" } };

beforeEach(() => {
  jest.clearAllMocks();
  (auth as jest.Mock).mockResolvedValue({ user: { id: "client-user" } });
  db.project.findFirst.mockResolvedValue(project);
  db.blogPost.findFirst.mockResolvedValue({ id: "b1", title: "Post", status: "CLIENT_REVIEW" });
  db.blogPost.updateMany.mockResolvedValue({ count: 1 });
});

it("only a client linked to the project gets through", async () => {
  db.project.findFirst.mockResolvedValue(null);
  expect(await clientDecideBlogPost("p1", "b1", "APPROVE")).toEqual({ ok: false, error: "Forbidden" });
  expect(db.project.findFirst.mock.calls[0][0].where).toEqual({ id: "p1", clientUsers: { some: { id: "client-user" } } });
});

it("a cancelled client is paused", async () => {
  db.project.findFirst.mockResolvedValue({ ...project, clientAccount: { businessName: "Acme", status: "ARCHIVED" } });
  expect(await clientDecideBlogPost("p1", "b1", "APPROVE")).toEqual({ ok: false, error: "Account paused" });
});

it("a post from another client is not found", async () => {
  db.blogPost.findFirst.mockResolvedValue(null);
  expect(await clientDecideBlogPost("p1", "other", "APPROVE")).toEqual({ ok: false, error: "Post not found" });
  expect(db.blogPost.findFirst.mock.calls[0][0].where).toEqual({ id: "other", clientAccountId: "cla" });
});

it("approve only moves a shared draft to APPROVED", async () => {
  expect((await clientDecideBlogPost("p1", "b1", "APPROVE")).ok).toBe(true);
  expect(db.blogPost.updateMany.mock.calls[0][0]).toMatchObject({
    where: { id: "b1", status: "CLIENT_REVIEW" },
    data: { status: "APPROVED", clientDecision: "APPROVED", clientDecidedById: "client-user" },
  });
});

it("request changes needs a note", async () => {
  expect(await clientDecideBlogPost("p1", "b1", "CHANGES", "  ")).toEqual({ ok: false, error: "Tell us what to change" });
  expect((await clientDecideBlogPost("p1", "b1", "CHANGES", "Shorter intro")).ok).toBe(true);
  expect(db.blogPost.updateMany.mock.calls[0][0].data).toMatchObject({ status: "CHANGES_REQUESTED", clientFeedback: "Shorter intro" });
});

it("post now publishes to WordPress only, and only when WordPress is set up", async () => {
  db.blogAutomationConfig.findUnique.mockResolvedValue({ wpAppPasswordEnc: null });
  expect((await clientDecideBlogPost("p1", "b1", "POST_NOW")).ok).toBe(false);
  expect(publishBlogTargets).not.toHaveBeenCalled();

  db.blogAutomationConfig.findUnique.mockResolvedValue({ wpAppPasswordEnc: "x", deliverToDrive: false });
  (publishBlogTargets as jest.Mock).mockResolvedValue({ ok: true, status: "PUBLISHED" });
  db.blogPost.findUnique.mockResolvedValue({ wpUrl: "https://acme.com/post/", error: null });
  expect(await clientDecideBlogPost("p1", "b1", "POST_NOW")).toEqual({ ok: true, message: "Posted to your website." });
  expect(publishBlogTargets).toHaveBeenCalledWith("b1", { wordpress: true, channels: [], drive: false }, { userId: "client-user" });
});

it("post now also delivers to Drive when the client's Drive switch is on", async () => {
  db.blogAutomationConfig.findUnique.mockResolvedValue({ wpAppPasswordEnc: "x", deliverToDrive: true });
  (publishBlogTargets as jest.Mock).mockResolvedValue({ ok: true, status: "PUBLISHED" });
  db.blogPost.findUnique.mockResolvedValue({ wpUrl: "https://acme.com/post/", error: null });
  await clientDecideBlogPost("p1", "b1", "POST_NOW");
  expect(publishBlogTargets).toHaveBeenCalledWith("b1", { wordpress: true, channels: [], drive: true }, { userId: "client-user" });
  expect(db.blogAutomationConfig.findUnique.mock.calls[0][0].select).toMatchObject({ deliverToDrive: true });
});

it("post now refuses a draft the team hasn't shared", async () => {
  db.blogPost.findFirst.mockResolvedValue({ id: "b1", title: "Post", status: "PENDING_APPROVAL" });
  expect((await clientDecideBlogPost("p1", "b1", "POST_NOW")).ok).toBe(false);
  expect(publishBlogTargets).not.toHaveBeenCalled();
});

it("keyword approval is scoped to the client's own lists", async () => {
  db.blogKeywordResearch.findFirst.mockResolvedValue(null);
  expect(await clientApproveKeywords("p1", "r-other", ["k"])).toEqual({ ok: false, error: "Keyword list not found" });
  expect(approveResearch).not.toHaveBeenCalled();

  db.blogKeywordResearch.findFirst.mockResolvedValue({ id: "r1" });
  (approveResearch as jest.Mock).mockResolvedValue({ queued: 1, parked: 0, steps: { task: "Task created" } });
  expect((await clientApproveKeywords("p1", "r1", ["k"])).ok).toBe(true);
  expect(approveResearch).toHaveBeenCalledWith("r1", ["k"], "client-user");
});

it("keyword rejection only touches the client's pending list", async () => {
  db.blogKeywordResearch.updateMany.mockResolvedValue({ count: 1 });
  expect((await clientRejectKeywords("p1", "r1", "More commercial")).ok).toBe(true);
  expect(db.blogKeywordResearch.updateMany.mock.calls[0][0].where).toEqual({
    id: "r1",
    clientAccountId: "cla",
    status: "PENDING_APPROVAL",
  });
});

it("post now is refused with a neutral message when Content is off for the agency", async () => {
  (contentFeatureBlock as jest.Mock).mockResolvedValueOnce("Content is off for this agency");
  db.blogAutomationConfig.findUnique.mockResolvedValue({ wpAppPasswordEnc: "x", deliverToDrive: true });
  expect(await clientDecideBlogPost("p1", "b1", "POST_NOW")).toEqual({
    ok: false,
    error: "Posting isn't available right now. Contact your agency.",
  });
  expect(contentFeatureBlock).toHaveBeenCalledWith("cla");
  expect(publishBlogTargets).not.toHaveBeenCalled();
});
