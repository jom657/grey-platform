jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: { project: { findFirst: jest.fn() }, notification: { createMany: jest.fn() }, user: { findMany: jest.fn(async () => []) } },
}));
jest.mock("@/lib/notifications/discord", () => ({ notifyDiscord: jest.fn() }));
jest.mock("@/lib/whatsapp/agent-send", () => ({ sendSystemMessageToProject: jest.fn().mockResolvedValue({ ok: true }) }));

import { notifyGbpPost, notifyGbpReview } from "@/lib/gbp/notify";
import prisma from "@/lib/prisma";
import type { GbpAutomationConfig, GbpPost, GbpReviewRecord } from "@prisma/client";

const findFirst = (prisma as unknown as { project: { findFirst: jest.Mock } }).project.findFirst;
const createMany = (prisma as unknown as { notification: { createMany: jest.Mock } }).notification.createMany;

const cfg = (over: Partial<GbpAutomationConfig> = {}): GbpAutomationConfig =>
  ({ clientAccountId: "c1", alertsEnabled: true, notifyInApp: true, notifyDiscord: false, notifyWhatsapp: null, ...over } as unknown as GbpAutomationConfig);
const post = (over: Partial<GbpPost> = {}): GbpPost =>
  ({ id: "p1", body: "Hello world", error: null, ...over } as unknown as GbpPost);

const findUsers = (prisma as unknown as { user: { findMany: jest.Mock } }).user.findMany;

beforeEach(() => {
  jest.clearAllMocks();
  findUsers.mockResolvedValue([]);
});

it("never notifies an agency staff owner of a lazily created project", async () => {
  findFirst.mockResolvedValue({ id: "proj1", ownerId: "agencyUser", members: [{ id: "u2" }] });
  findUsers.mockResolvedValue([{ id: "agencyUser" }]);
  await notifyGbpPost({ config: cfg(), post: post(), kind: "awaitingApproval" });
  expect(createMany.mock.calls[0][0].data.map((d: { userId: string }) => d.userId)).toEqual(["u2"]);
});

it("creates in-app notifications for owner + members", async () => {
  findFirst.mockResolvedValue({ id: "proj1", ownerId: "u1", members: [{ id: "u2" }] });
  await notifyGbpPost({ config: cfg(), post: post(), kind: "awaitingApproval" });
  expect(createMany).toHaveBeenCalledTimes(1);
  const data = createMany.mock.calls[0][0].data;
  expect(data.map((d: { userId: string }) => d.userId).sort()).toEqual(["u1", "u2"]);
  expect(data[0].title).toMatch(/awaiting approval/i);
});

it("links to the client's agency's portal Business Profile page, from the same project query", async () => {
  findFirst.mockResolvedValue({ id: "proj1", agencyId: "agB", ownerId: "u1", members: [] });
  await notifyGbpPost({ config: cfg(), post: post(), kind: "awaitingApproval" });
  expect(findFirst).toHaveBeenCalledTimes(1);
  expect(findFirst.mock.calls[0][0].select).toMatchObject({ agencyId: true });
  expect(createMany.mock.calls[0][0].data[0].linkUrl).toBe("/admin/agencies/agB/tools/gbp");
});

it("a review alert links to the agency's portal Business Profile page too", async () => {
  findFirst.mockResolvedValue({ id: "proj1", agencyId: "agB", ownerId: "u1", members: [] });
  const record = { reviewerName: "Sam", starRating: 2, comment: "Slow", replyText: null } as unknown as GbpReviewRecord;
  await notifyGbpReview({ config: cfg(), record, kind: "negative" });
  expect(findFirst.mock.calls[0][0].select).toMatchObject({ agencyId: true });
  expect(createMany.mock.calls[0][0].data[0].linkUrl).toBe("/admin/agencies/agB/tools/gbp");
});

it("skips entirely when alerts are disabled", async () => {
  await notifyGbpPost({ config: cfg({ alertsEnabled: false }), post: post(), kind: "published" });
  expect(findFirst).not.toHaveBeenCalled();
  expect(createMany).not.toHaveBeenCalled();
});

it("never throws when a channel errors", async () => {
  findFirst.mockRejectedValue(new Error("db down"));
  await expect(notifyGbpPost({ config: cfg(), post: post(), kind: "published" })).resolves.toBeUndefined();
});
