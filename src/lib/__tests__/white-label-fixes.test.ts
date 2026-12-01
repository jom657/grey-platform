/**
 * @jest-environment node
 *
 * Final review findings for white-label silence and lead sending.
 */
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    clientAccount: { findMany: jest.fn(), findUnique: jest.fn(), create: jest.fn() },
    client: { findMany: jest.fn() },
    user: { findMany: jest.fn() },
    project: { findUnique: jest.fn(), findMany: jest.fn(async () => []) },
    whatsappMessage: { create: jest.fn(), findUnique: jest.fn() },
    agencyConnection: { updateMany: jest.fn(), findUnique: jest.fn() },
  },
}));
jest.mock("@/lib/vault/queue", () => ({ enqueueVaultCollection: jest.fn() }));
jest.mock("@/lib/whatsapp/provider", () => ({ getProviderForProject: jest.fn() }));
jest.mock("@/lib/whatsapp/broadcaster", () => ({ broadcastMessage: jest.fn() }));
jest.mock("@/lib/whatsapp/message-handler", () => ({ createTaskFromMessage: jest.fn() }));
jest.mock("@/lib/notifications/discord", () => ({ notifyDiscord: jest.fn() }));

import prisma from "@/lib/prisma";
import { findWhiteLabelRecipients } from "@/lib/agencies/recipients";
import { markConnectionBroken } from "@/lib/agencies/connections";
import { newClientAgencyError } from "@/lib/clients/new-client";
import { notifyDiscord } from "@/lib/notifications/discord";
import { ensureClientAccount } from "@/lib/onboarding/services";
import { deliverToGroup } from "@/lib/whatsapp/agent-send";
import { getProviderForProject } from "@/lib/whatsapp/provider";
import { handleWhapiEvent } from "@/lib/whatsapp/whapi-webhook-handler";

const db = prisma as unknown as Record<string, Record<string, jest.Mock>>;

beforeEach(() => {
  jest.clearAllMocks();
  db.clientAccount.findMany.mockResolvedValue([]);
  db.client.findMany.mockResolvedValue([]);
  db.user.findMany.mockResolvedValue([]);
  db.agencyConnection.updateMany.mockResolvedValue({ count: 1 });
});

describe("findWhiteLabelRecipients", () => {
  it("catches addresses on the AI Agents client linked to a white-label client", async () => {
    db.client.findMany.mockResolvedValue([{ contactEmail: "Owner@x.com", ccEmails: ["cc@x.com"] }]);
    const hits = await findWhiteLabelRecipients(["owner@x.com", "cc@x.com", "other@x.com"]);
    expect([...hits].sort()).toEqual(["cc@x.com", "owner@x.com"]);
  });

  it("looks up AI Agents clients through the client account and the project link", async () => {
    await findWhiteLabelRecipients(["a@b.com"]);
    expect(db.client.findMany.mock.calls[0][0].where).toEqual({
      OR: [
        { clientAccount: { agency: { kind: "WHITE_LABEL" } } },
        { projectLink: { project: { agency: { kind: "WHITE_LABEL" } } } },
      ],
    });
  });

  it("doesn't block a team member whose address is on a white-label record", async () => {
    db.clientAccount.findMany.mockResolvedValue([
      { contactEmail: "Team@magnet.com", ccEmails: ["client@x.com"], project: null },
    ]);
    db.user.findMany.mockResolvedValue([{ email: "team@magnet.com" }]);
    const hits = await findWhiteLabelRecipients(["team@magnet.com", "client@x.com"]);
    expect([...hits]).toEqual(["client@x.com"]);
    expect(db.user.findMany.mock.calls[0][0].where).toMatchObject({
      role: { in: ["ADMIN", "MANAGER", "MEMBER"] },
      isActive: true,
    });
  });
});

describe("new client agency", () => {
  it("requires a choice", () => {
    expect(newClientAgencyError("")).not.toBeNull();
    expect(newClientAgencyError(null)).not.toBeNull();
    expect(newClientAgencyError("a1")).toBeNull();
  });
});

describe("ensureClientAccount", () => {
  it("refuses a dedupe hit in a different agency instead of attaching to it", async () => {
    db.clientAccount.findUnique.mockResolvedValue({ id: "c1", agencyId: "agency_magnet" });
    await expect(
      ensureClientAccount({ businessName: "Acme", contactEmail: "a@b.com", agencyId: "a1" }),
    ).rejects.toThrow("already exists under another agency");
  });

  it("returns a dedupe hit in the same agency", async () => {
    db.clientAccount.findUnique.mockResolvedValue({ id: "c1", agencyId: "a1" });
    expect(
      await ensureClientAccount({ businessName: "Acme", contactEmail: "a@b.com", agencyId: "a1" }),
    ).toEqual({ id: "c1", created: false });
  });

  it("still returns a hit when no agency was requested", async () => {
    db.clientAccount.findUnique.mockResolvedValue({ id: "c1", agencyId: "a1" });
    expect(await ensureClientAccount({ businessName: "Acme", contactEmail: "a@b.com" })).toEqual({
      id: "c1",
      created: false,
    });
  });
});

describe("agency WhatsApp status events", () => {
  it("a failed message delivery doesn't mark the connection broken", async () => {
    await handleWhapiEvent({ statuses: [{ id: "m1", status: "failed" }] }, { agencyId: "a1" });
    expect(db.agencyConnection.updateMany).not.toHaveBeenCalled();
  });

  it("a bare failed status doesn't either", async () => {
    await handleWhapiEvent({ statuses: [{ status: "failed" }] }, { agencyId: "a1" });
    expect(db.agencyConnection.updateMany).not.toHaveBeenCalled();
  });

  it("a logged out number marks it broken and alerts once on the change", async () => {
    await handleWhapiEvent({ statuses: [{ status: "logged_out" }] }, { agencyId: "a1" });
    expect(notifyDiscord).toHaveBeenCalledTimes(1);
    db.agencyConnection.updateMany.mockResolvedValue({ count: 0 });
    await handleWhapiEvent({ statuses: [{ status: "logged_out" }] }, { agencyId: "a1" });
    expect(notifyDiscord).toHaveBeenCalledTimes(1);
  });

  it("markConnectionBroken reports whether anything changed", async () => {
    db.agencyConnection.updateMany.mockResolvedValue({ count: 0 });
    expect(await markConnectionBroken("a1", "WHATSAPP", "x")).toBe(false);
    expect(db.agencyConnection.updateMany.mock.calls[0][0].where).toEqual({
      agencyId: "a1",
      service: "WHATSAPP",
      status: "CONNECTED",
    });
  });
});

describe("deliverToGroup", () => {
  it("counts a message as sent when the webhook echo stored the row first", async () => {
    (getProviderForProject as jest.Mock).mockResolvedValue({
      sendTextToGroup: jest.fn(async () => ({ messageId: "wa1" })),
    });
    db.whatsappMessage.create.mockRejectedValue(Object.assign(new Error("dup"), { code: "P2002" }));
    db.whatsappMessage.findUnique.mockResolvedValue({ id: "row1" });
    const r = await deliverToGroup({
      group: { id: "g", waGroupId: "1@g.us", name: "G", projectId: "p1" },
      body: "b",
      senderName: "K",
      senderPhone: "1",
    });
    expect(r).toEqual({ ok: true, messageId: "row1", groupName: "G" });
  });
});
