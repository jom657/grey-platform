/**
 * @jest-environment node
 */
jest.mock("@/lib/prisma", () => ({
  __esModule: true,
  default: {
    client: { findUnique: jest.fn() },
    whatsappGroup: { findUnique: jest.fn() },
    whatsappMessage: { findMany: jest.fn() },
  },
}));

import prisma from "@/lib/prisma";
import { readViaAgentKey } from "../agent-read";

const clientFind = prisma.client.findUnique as jest.Mock;
const groupFind = prisma.whatsappGroup.findUnique as jest.Mock;
const msgFind = prisma.whatsappMessage.findMany as jest.Mock;

const GROUP = { id: "g1", name: "Acme GC", projectId: "p1" };

function row(i: number, extra: object = {}) {
  return {
    id: `m${i}`,
    timestamp: new Date(Date.UTC(2026, 9, 1, 0, i)),
    senderName: "Client",
    senderPhone: "15550100",
    isOutbound: false,
    content: `msg ${i}`,
    mediaType: null,
    mediaMimeType: null,
    mediaFilename: null,
    mediaUrl: null,
    taskId: null,
    ...extra,
  };
}

beforeEach(() => {
  clientFind.mockReset();
  groupFind.mockReset();
  msgFind.mockReset();
});

describe("readViaAgentKey", () => {
  it("needs a target", async () => {
    const r = await readViaAgentKey({});
    expect(r).toMatchObject({ ok: false, code: "MISSING_TARGET" });
  });

  it("rejects a bad date", async () => {
    const r = await readViaAgentKey({ projectId: "p1", since: "yesterday-ish" });
    expect(r).toMatchObject({ ok: false, code: "BAD_INPUT" });
    expect(msgFind).not.toHaveBeenCalled();
  });

  it("reports a project without a group", async () => {
    groupFind.mockResolvedValue(null);
    const r = await readViaAgentKey({ projectId: "p1" });
    expect(r).toMatchObject({ ok: false, code: "NO_GROUP" });
  });

  it("resolves a client through its linked project", async () => {
    clientFind.mockResolvedValue({ projectLink: { projectId: "p1" } });
    groupFind.mockResolvedValue(GROUP);
    msgFind.mockResolvedValue([row(2), row(1)]);
    const r = await readViaAgentKey({ clientId: "c1" });
    expect(groupFind).toHaveBeenCalledWith(expect.objectContaining({ where: { projectId: "p1" } }));
    expect(r.ok && r.messages.map((m) => m.id)).toEqual(["m1", "m2"]);
    expect(r.ok && r.hasMore).toBe(false);
    expect(r.ok && r.nextBefore).toBeNull();
  });

  it("refuses a client and project pointing at different groups", async () => {
    clientFind.mockResolvedValue({ projectLink: { projectId: "p1" } });
    groupFind.mockResolvedValueOnce({ id: "g1" }).mockResolvedValueOnce({ id: "g2" });
    const r = await readViaAgentKey({ clientId: "c1", projectId: "p2" });
    expect(r).toMatchObject({ ok: false, code: "AMBIGUOUS" });
  });

  it("pages: newest `limit`, oldest first, cursor = oldest returned", async () => {
    groupFind.mockResolvedValue(GROUP);
    msgFind.mockResolvedValue([row(5), row(4), row(3)]); // limit 2 → fetched 3
    const r = await readViaAgentKey({ projectId: "p1", limit: 2 });
    if (!r.ok) throw new Error(r.error);
    expect(msgFind.mock.calls[0][0].take).toBe(3);
    expect(r.messages.map((m) => m.id)).toEqual(["m4", "m5"]);
    expect(r.hasMore).toBe(true);
    expect(r.nextBefore).toBe(row(4).timestamp.toISOString());
  });

  it("applies since / before / search and caps the limit", async () => {
    groupFind.mockResolvedValue(GROUP);
    msgFind.mockResolvedValue([]);
    await readViaAgentKey({ projectId: "p1", since: "2026-10-01", before: "2026-10-05T00:00:00Z", search: " invoice ", limit: 999 });
    const args = msgFind.mock.calls[0][0];
    expect(args.where).toEqual({
      groupId: "g1",
      timestamp: { gte: new Date("2026-10-01"), lt: new Date("2026-10-05T00:00:00Z") },
      content: { contains: "invoice", mode: "insensitive" },
    });
    expect(args.take).toBe(201);
  });

  it("returns media info only for media messages", async () => {
    groupFind.mockResolvedValue(GROUP);
    msgFind.mockResolvedValue([row(1, { mediaType: "image", mediaMimeType: "image/jpeg", mediaUrl: "https://x/y.jpg" })]);
    const r = await readViaAgentKey({ projectId: "p1" });
    expect(r.ok && r.messages[0].media).toEqual({ type: "image", mimeType: "image/jpeg", filename: null, url: "https://x/y.jpg" });
  });
});
