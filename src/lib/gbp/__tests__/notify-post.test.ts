jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: { project: { findFirst: jest.fn() }, notification: { createMany: jest.fn() } },
}));
jest.mock("@/lib/notifications/discord", () => ({ notifyDiscord: jest.fn() }));
jest.mock("@/lib/whatsapp/agent-send", () => ({ sendSystemMessageToProject: jest.fn().mockResolvedValue({ ok: true }) }));

import { notifyGbpPost } from "@/lib/gbp/notify";
import prisma from "@/lib/prisma";
import type { GbpAutomationConfig, GbpPost } from "@prisma/client";

const findFirst = (prisma as unknown as { project: { findFirst: jest.Mock } }).project.findFirst;
const createMany = (prisma as unknown as { notification: { createMany: jest.Mock } }).notification.createMany;

const cfg = (over: Partial<GbpAutomationConfig> = {}): GbpAutomationConfig =>
  ({ clientAccountId: "c1", alertsEnabled: true, notifyInApp: true, notifyDiscord: false, notifyWhatsapp: null, ...over } as unknown as GbpAutomationConfig);
const post = (over: Partial<GbpPost> = {}): GbpPost =>
  ({ id: "p1", body: "Hello world", error: null, ...over } as unknown as GbpPost);

beforeEach(() => jest.clearAllMocks());

it("creates in-app notifications for owner + members", async () => {
  findFirst.mockResolvedValue({ id: "proj1", ownerId: "u1", members: [{ id: "u2" }] });
  await notifyGbpPost({ config: cfg(), post: post(), kind: "awaitingApproval" });
  expect(createMany).toHaveBeenCalledTimes(1);
  const data = createMany.mock.calls[0][0].data;
  expect(data.map((d: { userId: string }) => d.userId).sort()).toEqual(["u1", "u2"]);
  expect(data[0].title).toMatch(/awaiting approval/i);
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
