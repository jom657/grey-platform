/** @jest-environment node */
/** Live updates of one website build: our team only. The database is in memory. */
import { createFakeDb } from "@/lib/websites/__tests__/fake-db";

const mockDb = createFakeDb();
jest.mock("@/lib/prisma", () => ({ __esModule: true, default: mockDb.client }));
const auth = jest.fn();
jest.mock("@/lib/auth", () => ({ auth: () => auth() }));

// Real broadcaster, wrapped so the test sees who subscribes and that the route lets go.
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

import { GET } from "../route";
import { broadcastRunEvent } from "@/lib/agents/skills/run-broadcaster";

const get = (buildId: string) => GET(new Request("http://x"), { params: Promise.resolve({ buildId }) });
const as = (id: string | null) => auth.mockResolvedValue(id ? { user: { id, role: "ADMIN" } } : null);
const frame = (event: unknown) => `data: ${JSON.stringify(event)}\n\n`;
const decode = (v: Uint8Array | undefined) => new TextDecoder().decode(v);
const reads = () => mockDb.calls.filter((c) => c.model !== "user");
const SNAPSHOT = { type: "snapshot", status: "RUNNING", content: "Partial reply" };

const MODULES = process.env.PLATFORM_ENABLED_MODULES;
beforeEach(() => {
  mockDb.clear();
  jest.clearAllMocks();
  process.env.PLATFORM_ENABLED_MODULES = "websites";
  const user = (id: string, role: string, isActive = true, agencyId: string | null = null) =>
    mockDb.add("user", { id, name: id, email: `${id}@example.test`, role, isActive, agencyId });
  user("member", "MEMBER");
  user("owner", "AGENCY", true, "a1");
  user("house", "AGENCY", true, "agency_magnet");
  user("client", "CLIENT");
  user("switched-off", "ADMIN", false);
  mockDb.add("websiteBuild", { id: "b1" });
  const message = (buildId: string, role: string, minute: number, status: string | null, content: string) =>
    mockDb.add("websiteMessage", { buildId, role, status, content, createdAt: new Date(2026, 0, 1, 0, minute) });
  message("b1", "ASSISTANT", 1, "DONE", "Older reply");
  message("b1", "ASSISTANT", 2, "RUNNING", "Partial reply");
  message("b1", "USER", 3, null, "Question");
  message("b2", "ASSISTANT", 4, "DONE", "Another build's");
  as("member");
});
afterAll(() => {
  if (MODULES === undefined) delete process.env.PLATFORM_ENABLED_MODULES;
  else process.env.PLATFORM_ENABLED_MODULES = MODULES;
});

async function expectNotFound(res: Response) {
  expect(res.status).toBe(404);
  expect(await res.json()).toEqual({ error: "Not found" });
  expect(subscribeSpy).not.toHaveBeenCalled();
}

describe("GET /api/websites/builds/[buildId]/events", () => {
  it.each([
    ["an agency owner", "owner"],
    ["Magnet Marketing's own agency login", "house"],
    ["a client", "client"],
    ["a switched-off admin", "switched-off"],
    ["a signed-out visitor", null],
  ])("tells %s nothing, without reading the id or a build", async (_who, id) => {
    as(id);
    const params = jest.fn();
    await expectNotFound(await GET(new Request("http://x"), { get params() { params(); return Promise.resolve({ buildId: "b1" }); } }));
    expect(params).not.toHaveBeenCalled();
    expect(reads()).toEqual([]);
  });

  it("tells our team nothing while the module is off", async () => {
    process.env.PLATFORM_ENABLED_MODULES = "";
    await expectNotFound(await get("b1"));
    expect(reads()).toEqual([]);
  });

  it("404s for an unknown build", async () => {
    await expectNotFound(await get("nope"));
  });

  it.each([["empty", ""], ["too long", "x".repeat(65)]])("404s for an %s id without a database read", async (_case, id) => {
    await expectNotFound(await get(id));
    expect(reads()).toEqual([]);
  });

  it("gives a MEMBER the snapshot of the latest reply, then the build's events, and lets go when they leave", async () => {
    const res = await get("b1");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/event-stream");
    expect(res.headers.get("cache-control")).toBe("no-cache, no-transform");
    const reader = res.body!.getReader();
    expect(decode((await reader.read()).value)).toBe(frame(SNAPSHOT));

    broadcastRunEvent("website:b2", { type: "text", text: "Not this build" });
    broadcastRunEvent("website:b1", { type: "text", text: "More" });
    expect(decode((await reader.read()).value)).toBe(frame({ type: "text", text: "More" }));

    expect(unsubscribeSpy).not.toHaveBeenCalled();
    await reader.cancel();
    expect(unsubscribeSpy).toHaveBeenCalledWith("website:b1", subscribeSpy.mock.calls[0][1]);
  });

  it("sends an empty snapshot for a build with no reply yet", async () => {
    mockDb.add("websiteBuild", { id: "new" });
    const reader = (await get("new")).body!.getReader();
    expect(decode((await reader.read()).value)).toBe(frame({ type: "snapshot", status: "", content: "" }));
    await reader.cancel();
  });

  it("keeps an event broadcast while the snapshot is read and sends it after the snapshot", async () => {
    const done = { type: "done", messageId: "r1" };
    const read = mockDb.client.websiteMessage.findFirst.getMockImplementation()!;
    mockDb.client.websiteMessage.findFirst.mockImplementationOnce(async (args) => {
      broadcastRunEvent("website:b1", done);
      return read(args);
    });
    const reader = (await get("b1")).body!.getReader();
    expect(decode((await reader.read()).value)).toBe(frame(SNAPSHOT));
    expect(decode((await reader.read()).value)).toBe(frame(done));
    await reader.cancel();
  });

  it("unsubscribes when the snapshot can't be read", async () => {
    mockDb.client.websiteMessage.findFirst.mockRejectedValueOnce(new Error("database down"));
    await expect(get("b1")).rejects.toThrow("database down");
    expect(unsubscribeSpy).toHaveBeenCalledWith("website:b1", subscribeSpy.mock.calls[0][1]);
  });

  it("pings every 25 seconds and stops when the reader leaves", async () => {
    jest.useFakeTimers({ doNotFake: ["setImmediate"] }); // the fake database takes turns with setImmediate
    try {
      const reader = (await get("b1")).body!.getReader();
      await reader.read(); // snapshot
      jest.advanceTimersByTime(25_000);
      expect(decode((await reader.read()).value)).toBe(": ping\n\n");
      await reader.cancel();
      expect(jest.getTimerCount()).toBe(0);
    } finally {
      jest.useRealTimers();
    }
  });

  // The stream outlives the check at the door, so it is made again at every ping.
  it.each([
    ["became a client", () => void (mockDb.row("user", "member").role = "CLIENT")],
    ["became an agency user", () => void (mockDb.row("user", "member").role = "AGENCY")],
    ["was switched off", () => void (mockDb.row("user", "member").isActive = false)],
    ["was deleted", () => void (mockDb.rows.user.length = 0)],
    ["can't be checked", () => void mockDb.client.user.findUnique.mockRejectedValueOnce(new Error("database down"))],
    ["lost the module", () => void (process.env.PLATFORM_ENABLED_MODULES = "")],
  ])("closes an open stream at the next ping when its reader %s", async (_case, change) => {
    const error = jest.spyOn(console, "error").mockImplementation(() => {});
    jest.useFakeTimers({ doNotFake: ["setImmediate"] });
    try {
      const reader = (await get("b1")).body!.getReader();
      await reader.read(); // snapshot
      auth.mockRejectedValue(new Error("there is no request any more"));

      jest.advanceTimersByTime(25_000);
      await new Promise((r) => setImmediate(() => setImmediate(r)));
      expect(unsubscribeSpy).not.toHaveBeenCalled();
      await reader.read(); // ping

      change();
      jest.advanceTimersByTime(25_000);
      await new Promise((r) => setImmediate(() => setImmediate(r)));
      expect(unsubscribeSpy).toHaveBeenCalledWith("website:b1", subscribeSpy.mock.calls[0][1]);
      expect(jest.getTimerCount()).toBe(0);
      broadcastRunEvent("website:b1", { type: "text", text: "Not for them" });
      await reader.read(); // ping
      expect((await reader.read()).done).toBe(true);
    } finally {
      jest.useRealTimers();
      error.mockRestore();
    }
  });
});
