/** @jest-environment node */
const portalAuth = jest.fn();
jest.mock("@/lib/auth", () => ({ portalAuth: () => portalAuth() }));

// A tenantDb that only knows agency A's chat "chatA" and its latest reply.
const tenantDb = jest.fn((agencyId: string) => ({
  agentChat: {
    findFirst: jest.fn(async (a: { where: { id: string } }) => (agencyId === "A" && a.where.id === "chatA" ? { id: "chatA" } : null)),
  },
  agentChatMessage: {
    findFirst: jest.fn(async () => (agencyId === "A" ? { status: "RUNNING", content: "Partial reply" } : null)),
  },
}));
jest.mock("@/lib/tenant/db", () => ({ tenantDb: (id: string) => tenantDb(id) }));

import { GET } from "../route";
import { broadcastRunEvent } from "@/lib/agents/skills/run-broadcaster";

const ctx = (chatId: string) => ({ params: Promise.resolve({ chatId }) });
const staffA = { viewer: "agency", userId: "uA", agencyId: "A", agencyRole: "STAFF", canWrite: true };
const staffB = { viewer: "agency", userId: "uB", agencyId: "B", agencyRole: "STAFF", canWrite: true };

beforeEach(() => jest.clearAllMocks());

describe("GET /api/agency-agents/chats/[chatId]/events", () => {
  it("404s without a portal session", async () => {
    portalAuth.mockResolvedValue(null);
    const res = await GET(new Request("http://x"), ctx("chatA"));
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "Not found" });
    expect(tenantDb).not.toHaveBeenCalled();
  });

  it("404s for another agency's chat, through that agency's tenantDb", async () => {
    portalAuth.mockResolvedValue(staffB);
    const res = await GET(new Request("http://x"), ctx("chatA"));
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "Not found" });
    expect(tenantDb).toHaveBeenCalledWith("B");
  });

  it("streams a snapshot first, then the chat's events, and unsubscribes on cancel", async () => {
    portalAuth.mockResolvedValue(staffA);
    const res = await GET(new Request("http://x"), ctx("chatA"));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/event-stream");
    const reader = res.body!.getReader();
    const decode = (v: Uint8Array | undefined) => new TextDecoder().decode(v);

    const first = await reader.read();
    expect(decode(first.value)).toBe(`data: ${JSON.stringify({ type: "snapshot", status: "RUNNING", content: "Partial reply" })}\n\n`);

    broadcastRunEvent("agent-chat:chatA", { type: "text", text: "More" });
    broadcastRunEvent("agent-chat:other", { type: "text", text: "Not this chat" });
    const second = await reader.read();
    expect(decode(second.value)).toBe(`data: ${JSON.stringify({ type: "text", text: "More" })}\n\n`);

    await reader.cancel();
    // After cancel nothing is subscribed: a broadcast doesn't throw or reach the closed stream.
    expect(() => broadcastRunEvent("agent-chat:chatA", { type: "text", text: "Late" })).not.toThrow();
  });

  it("sends a ping comment every 25 seconds", async () => {
    jest.useFakeTimers();
    try {
      portalAuth.mockResolvedValue(staffA);
      const res = await GET(new Request("http://x"), ctx("chatA"));
      const reader = res.body!.getReader();
      await reader.read(); // snapshot
      jest.advanceTimersByTime(25_000);
      const ping = await reader.read();
      expect(new TextDecoder().decode(ping.value)).toBe(": ping\n\n");
      await reader.cancel();
    } finally {
      jest.useRealTimers();
    }
  });
});
