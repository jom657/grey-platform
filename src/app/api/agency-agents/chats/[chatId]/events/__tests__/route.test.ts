/** @jest-environment node */
const portalAuth = jest.fn();
const portalViewerActive = jest.fn();
jest.mock("@/lib/auth", () => ({ portalAuth: () => portalAuth(), portalViewerActive: (me: unknown) => portalViewerActive(me) }));

// Real broadcaster, with unsubscribeRun wrapped so the test can see the route let go.
const subscribeSpy = jest.fn();
const unsubscribeSpy = jest.fn();
jest.mock("@/lib/agents/skills/run-broadcaster", () => {
  const actual = jest.requireActual("@/lib/agents/skills/run-broadcaster");
  return {
    ...actual,
    subscribeRun: (...a: unknown[]) => {
      subscribeSpy(...a);
      return actual.subscribeRun(...a);
    },
    unsubscribeRun: (...a: unknown[]) => {
      unsubscribeSpy(...a);
      return actual.unsubscribeRun(...a);
    },
  };
});

// Runs while the route reads the snapshot (to broadcast "between the read and the subscribe").
let duringSnapshotRead: () => void = () => {};
// A tenantDb that only knows agency A's chats, "chatA" and our team's own "chatT", and their latest reply.
const CHATS: Record<string, unknown>[] = [{ id: "chatA", access: "AGENCY" }, { id: "chatT", access: "TEAM" }];
const tenantDb = jest.fn((agencyId: string) => ({
  agentChat: {
    findFirst: jest.fn(async (a: { where: Record<string, unknown> }) =>
      agencyId === "A" ? (CHATS.find((c) => Object.entries(a.where).every(([k, v]) => c[k] === v)) ?? null) : null,
    ),
  },
  agentChatMessage: {
    findFirst: jest.fn(async () => {
      duringSnapshotRead();
      return agencyId === "A" ? { status: "RUNNING", content: "Partial reply" } : null;
    }),
  },
}));
jest.mock("@/lib/tenant/db", () => ({ tenantDb: (id: string) => tenantDb(id) }));

import { GET } from "../route";
import { broadcastRunEvent } from "@/lib/agents/skills/run-broadcaster";

const ctx = (chatId: string) => ({ params: Promise.resolve({ chatId }) });
const staffA = { viewer: "agency", userId: "uA", agencyId: "A", agencyRole: "STAFF", canWrite: true };
const staffB = { viewer: "agency", userId: "uB", agencyId: "B", agencyRole: "STAFF", canWrite: true };
const adminInA = { viewer: "team", userId: "t2", agencyId: "A", teamRole: "ADMIN", canWrite: true };
const memberInA = { viewer: "team", userId: "t1", agencyId: "A", teamRole: "MEMBER", canWrite: false };

beforeEach(() => {
  jest.clearAllMocks();
  portalViewerActive.mockResolvedValue(true);
  duringSnapshotRead = () => {};
});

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

  it("404s for a team chat of the agency's own, whatever the request says, and subscribes nothing", async () => {
    portalAuth.mockResolvedValue(staffA);
    for (const url of ["http://x", "http://x?access=TEAM&viewer=team"]) {
      const res = await GET(new Request(url), ctx("chatT"));
      expect(res.status).toBe(404);
      expect(await res.json()).toEqual({ error: "Not found" });
    }
    portalAuth.mockResolvedValue(staffB);
    expect((await GET(new Request("http://x"), ctx("chatT"))).status).toBe(404);
    expect(subscribeSpy).not.toHaveBeenCalled();
  });

  it("opens both levels for our team, a MEMBER included", async () => {
    for (const me of [adminInA, memberInA]) {
      portalAuth.mockResolvedValue(me);
      for (const id of ["chatA", "chatT"]) {
        const res = await GET(new Request("http://x"), ctx(id));
        expect(res.status).toBe(200);
        await res.body!.cancel();
      }
    }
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
    expect(unsubscribeSpy).toHaveBeenCalledWith("agent-chat:chatA", expect.anything());
  });

  it("keeps an event broadcast while the snapshot is read and sends it right after the snapshot", async () => {
    portalAuth.mockResolvedValue(staffA);
    duringSnapshotRead = () => broadcastRunEvent("agent-chat:chatA", { type: "done", messageId: "r1" });
    const res = await GET(new Request("http://x"), ctx("chatA"));
    const reader = res.body!.getReader();
    const decode = (v: Uint8Array | undefined) => new TextDecoder().decode(v);
    expect(decode((await reader.read()).value)).toContain('"type":"snapshot"');
    expect(decode((await reader.read()).value)).toBe(`data: ${JSON.stringify({ type: "done", messageId: "r1" })}\n\n`);
    await reader.cancel();
  });

  it("subscribes nothing for a refused request", async () => {
    portalAuth.mockResolvedValue(staffB);
    expect((await GET(new Request("http://x"), ctx("chatA"))).status).toBe(404);
    portalAuth.mockResolvedValue(null);
    expect((await GET(new Request("http://x"), ctx("chatA"))).status).toBe(404);
    expect(subscribeSpy).not.toHaveBeenCalled();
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
      // The ping interval is cleared on cancel.
      expect(jest.getTimerCount()).toBe(0);
    } finally {
      jest.useRealTimers();
    }
  });

  it.each([["an agency user", staffA], ["our team", adminInA]])("closes at the next ping when %s may no longer see the agency", async (_who, me) => {
    jest.useFakeTimers();
    try {
      portalAuth.mockResolvedValue(me);
      const reader = (await GET(new Request("http://x"), ctx("chatA"))).body!.getReader();
      await reader.read(); // snapshot
      portalViewerActive.mockResolvedValue(false);
      await jest.advanceTimersByTimeAsync(25_000);
      await reader.read(); // the ping that asked
      expect((await reader.read()).done).toBe(true);
      expect(portalViewerActive).toHaveBeenCalledWith(me);
      expect(unsubscribeSpy).toHaveBeenCalledWith("agent-chat:chatA", expect.anything());
    } finally {
      jest.useRealTimers();
    }
  });
});
