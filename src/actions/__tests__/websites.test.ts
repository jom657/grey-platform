/** @jest-environment node */
/** The Websites actions: our team only, on clients of any agency. The database is in memory. */
import { createFakeDb } from "@/lib/websites/__tests__/fake-db";

const mockDb = createFakeDb();
jest.mock("@/lib/prisma", () => ({ __esModule: true, default: mockDb.client }));
const auth = jest.fn();
jest.mock("@/lib/auth", () => ({ auth: () => auth() }));
const enqueue = jest.fn();
jest.mock("@/lib/websites/queue", () => ({ enqueueWebsiteRun: (id: string) => enqueue(id) }));
const broadcast = jest.fn();
jest.mock("@/lib/agents/skills/run-broadcaster", () => ({ broadcastRunEvent: (...a: unknown[]) => broadcast(...a) }));

import * as actions from "@/actions/websites";
import { registerRun, unregisterRun } from "@/lib/agency-agents/run-registry";
import { STALE_QUEUED_ERROR, STALE_RUN_ERROR } from "@/lib/agency-agents/run-shared";

const { createWebsiteBuild, getWebsiteBuild, listWebsiteBuilds, searchWebsiteClients, sendWebsiteMessage, stopWebsiteRun } = actions;
const { rows } = mockDb;
const NOT_FOUND = { error: "Not found." };
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000);
const as = (id: string | null) => auth.mockResolvedValue(id ? { user: { id, role: "ADMIN" } } : null);

/** Fails the test when an action answered with an error. */
function ok<T>(r: T | { error: string }): T {
  if (r && typeof r === "object" && "error" in r) throw new Error(r.error);
  return r as T;
}

function addClient(id: string, businessName: string, agencyId = "a1", status = "ACTIVE") {
  return mockDb.add("clientAccount", { id, businessName, agencyId, status });
}
function addBuild(id: string, over: Record<string, unknown> = {}) {
  return mockDb.add("websiteBuild", { id, agencyId: "a1", clientAccountId: "c1", slug: "ace-c1", title: "New chat", createdById: "member", ...over });
}
const addReply = (id: string, buildId: string, over: Record<string, unknown>) =>
  mockDb.add("websiteMessage", { id, buildId, role: "ASSISTANT", createdAt: ago(1), ...over });

const ENV = { modules: process.env.PLATFORM_ENABLED_MODULES, mode: process.env.OUTBOUND_MODE, agents: process.env.AGENTS };
function setEnv(key: string, v: string | undefined) {
  if (v === undefined) delete process.env[key];
  else process.env[key] = v;
}

beforeEach(() => {
  mockDb.clear();
  jest.clearAllMocks();
  enqueue.mockReset().mockResolvedValue(undefined);
  setEnv("PLATFORM_ENABLED_MODULES", "websites");
  setEnv("OUTBOUND_MODE", "off");
  setEnv("AGENTS", "on");
  mockDb.add("agency", { id: "a1", name: "North Star" });
  mockDb.add("agency", { id: "agency_magnet", name: "House" });
  const user = (id: string, role: string, isActive = true, agencyId: string | null = null) =>
    mockDb.add("user", { id, name: id, email: `${id}@example.test`, role, isActive, agencyId });
  user("member", "MEMBER");
  user("owner", "AGENCY", true, "a1");
  user("house", "AGENCY", true, "agency_magnet");
  user("client", "CLIENT");
  user("switched-off", "ADMIN", false);
  addClient("c1", "Ace");
  addClient("c2", "Bolt", "agency_magnet");
  addClient("gone", "Gone Plumbing", "a1", "CANCELLED");
  as("member");
});
afterAll(() => {
  setEnv("PLATFORM_ENABLED_MODULES", ENV.modules);
  setEnv("OUTBOUND_MODE", ENV.mode);
  setEnv("AGENTS", ENV.agents);
});

describe("who gets in", () => {
  const calls: [string, () => Promise<unknown>][] = [
    ["listWebsiteBuilds", () => listWebsiteBuilds({})],
    ["searchWebsiteClients", () => searchWebsiteClients({ query: "Ace" })],
    ["createWebsiteBuild", () => createWebsiteBuild({ clientAccountId: "c1" })],
    ["getWebsiteBuild", () => getWebsiteBuild("b1")],
    ["sendWebsiteMessage", () => sendWebsiteMessage({ buildId: "b1", text: "Hi" })],
    ["stopWebsiteRun", () => stopWebsiteRun("b1")],
  ];
  const visitors: [string, string | null][] = [
    ["an agency owner", "owner"],
    ["Magnet's own agency login", "house"],
    ["a client", "client"],
    ["a switched-off admin", "switched-off"],
    ["a signed-out visitor", null],
  ];

  it("these are all the actions", () => {
    expect(Object.keys(actions).sort()).toEqual(calls.map(([name]) => name).sort());
  });

  describe.each(calls)("%s", (_name, call) => {
    beforeEach(() => {
      addBuild("b1");
      addReply("r1", "b1", { status: "RUNNING", startedAt: ago(31) }); // stale, so even a clean-up would show
    });
    const refused = async () => {
      const before = JSON.stringify(rows);
      expect(await call()).toEqual(NOT_FOUND);
      expect(mockDb.calls.filter((c) => c.model !== "user")).toEqual([]);
      expect(JSON.stringify(rows)).toBe(before);
      expect(enqueue).not.toHaveBeenCalled();
      expect(broadcast).not.toHaveBeenCalled();
    };

    it.each(visitors)("tells %s nothing, and reads and writes nothing", async (_who, id) => {
      as(id);
      await refused();
    });

    it("tells our team nothing while the module is off", async () => {
      setEnv("PLATFORM_ENABLED_MODULES", "");
      await refused();
    });
  });

  it("refuses before it looks at the input", async () => {
    as("owner");
    const bad = undefined as never;
    for (const call of [
      listWebsiteBuilds(bad), searchWebsiteClients(bad), createWebsiteBuild(bad), getWebsiteBuild(bad), stopWebsiteRun(bad),
      sendWebsiteMessage({ buildId: "b1", text: "" }),
    ]) {
      expect(await call).toEqual(NOT_FOUND);
    }
  });
});

describe("ids from the browser", () => {
  it.each([["empty", ""], ["too long", "x".repeat(65)], ["not a string", { not: "x" }], ["null", null]])("%s: Not found.", async (_case, raw) => {
    const id = raw as string;
    addBuild("b1");
    mockDb.calls.length = 0;
    expect(await listWebsiteBuilds({ clientAccountId: id })).toEqual(NOT_FOUND);
    expect(await listWebsiteBuilds({ agencyId: id })).toEqual(NOT_FOUND);
    expect(await searchWebsiteClients({ clientAccountId: id })).toEqual(NOT_FOUND);
    expect(await searchWebsiteClients({ agencyId: id })).toEqual(NOT_FOUND);
    expect(await createWebsiteBuild({ clientAccountId: id })).toEqual(NOT_FOUND);
    expect(await getWebsiteBuild(id)).toEqual(NOT_FOUND);
    expect(await sendWebsiteMessage({ buildId: id, text: "Hi" })).toEqual(NOT_FOUND);
    expect(await stopWebsiteRun(id)).toEqual(NOT_FOUND);
    expect(mockDb.calls.filter((c) => c.model !== "user")).toEqual([]);
  });

  it("an unknown build: Not found.", async () => {
    expect(await getWebsiteBuild("nope")).toEqual(NOT_FOUND);
    expect(await sendWebsiteMessage({ buildId: "nope", text: "Hi" })).toEqual(NOT_FOUND);
    expect(await stopWebsiteRun("nope")).toEqual(NOT_FOUND);
  });
});

describe("createWebsiteBuild", () => {
  const made = async (clientAccountId: string) => mockDb.row("websiteBuild", ok(await createWebsiteBuild({ clientAccountId })).buildId);

  it.each([["c1", "a1"], ["c2", "agency_magnet"]])("a MEMBER can start one for %s; the agency comes from the client", async (id, agencyId) => {
    expect(await made(id)).toMatchObject({ clientAccountId: id, agencyId, title: "New chat", createdById: "member", stage: null });
  });

  it("a cancelled or unknown client: Not found.", async () => {
    expect(await createWebsiteBuild({ clientAccountId: "gone" })).toEqual(NOT_FOUND);
    expect(await createWebsiteBuild({ clientAccountId: "nope" })).toEqual(NOT_FOUND);
    expect(rows.websiteBuild).toEqual([]);
  });

  it("a renamed client's second build has the first one's slug", async () => {
    const first = await made("c1");
    expect(first.slug).toBe("ace-c1");
    mockDb.row("clientAccount", "c1").businessName = "Zeta Drains";
    expect((await made("c1")).slug).toBe("ace-c1");
  });

  it("two clients never share a folder, also with the same name and the same end of their id", async () => {
    addClient("clx1-tail66", "Twin", "a1");
    addClient("clx2-tail66", "Twin", "agency_magnet");
    const first = await made("clx1-tail66");
    const second = await made("clx2-tail66");
    expect([first.slug, second.slug]).toEqual(["twin-tail66", "twin-clx2-tail66"]);
    expect((await made("clx2-tail66")).slug).toBe("twin-clx2-tail66");
  });
});

describe("sendWebsiteMessage", () => {
  beforeEach(() => void addBuild("b1"));

  it("saves the message and a waiting reply, names the build and queues the reply", async () => {
    const { messageId } = ok(await sendWebsiteMessage({ buildId: "b1", text: "  Build a site\nwith 3 pages  " }));
    const [message, reply] = rows.websiteMessage as { createdAt: Date }[];
    expect(message).toMatchObject({ buildId: "b1", role: "USER", content: "Build a site\nwith 3 pages", createdById: "member", status: null });
    expect(reply).toMatchObject({ id: messageId, buildId: "b1", role: "ASSISTANT", status: "QUEUED" });
    expect(reply.createdAt.getTime()).toBeGreaterThan(message.createdAt.getTime());
    expect(mockDb.row("websiteBuild", "b1").title).toBe("Build a site with 3 pages");
    expect(enqueue.mock.calls).toEqual([[messageId]]);
  });

  it("two sends at once: one goes, the other is told the build is already running", async () => {
    const answers = await Promise.all([
      sendWebsiteMessage({ buildId: "b1", text: "one" }),
      sendWebsiteMessage({ buildId: "b1", text: "two" }),
    ]);
    expect(answers.filter((a) => "messageId" in a)).toHaveLength(1);
    expect(answers.filter((a) => "error" in a)).toEqual([{ error: "This build is already running." }]);
    expect(rows.websiteMessage).toHaveLength(2);
    expect(enqueue).toHaveBeenCalledTimes(1);
  });

  it("two builds don't wait for each other", async () => {
    addBuild("b2", { agencyId: "agency_magnet", clientAccountId: "c2" });
    for (const r of await Promise.all(["b1", "b2"].map((buildId) => sendWebsiteMessage({ buildId, text: "go" })))) ok(r);
    expect(enqueue).toHaveBeenCalledTimes(2);
  });

  it("only the first message names the build", async () => {
    ok(await sendWebsiteMessage({ buildId: "b1", text: "First" }));
    rows.websiteMessage[1].status = "DONE";
    ok(await sendWebsiteMessage({ buildId: "b1", text: "Second" }));
    expect(mockDb.row("websiteBuild", "b1").title).toBe("First");
  });

  it.each([
    ["RUNNING for 31 minutes", { status: "RUNNING", startedAt: ago(31) }, STALE_RUN_ERROR],
    ["waiting for over 2 hours", { status: "QUEUED", createdAt: ago(121) }, STALE_QUEUED_ERROR],
  ])("a reply %s becomes FAILED and the send goes through", async (_case, over, text) => {
    addReply("stuck", "b1", over);
    expect(ok(await sendWebsiteMessage({ buildId: "b1", text: "Again" })).messageId).toEqual(expect.any(String));
    expect(mockDb.row("websiteMessage", "stuck")).toMatchObject({ status: "FAILED", error: text });
  });

  it.each([["empty", "  "], ["too long", "x".repeat(8001)], ["not text", 5]])("refuses a message that is %s", async (_case, text) => {
    expect(await sendWebsiteMessage({ buildId: "b1", text: text as string })).toEqual({ error: "Write a message of up to 8,000 characters." });
    expect(rows.websiteMessage).toEqual([]);
  });

  it("OUTBOUND_MODE=off without AGENTS=on: nothing is saved or queued", async () => {
    setEnv("AGENTS", undefined);
    expect(await sendWebsiteMessage({ buildId: "b1", text: "Hi" })).toEqual({ error: "Agents are not running right now." });
    expect(rows.websiteMessage).toEqual([]);
    expect(enqueue).not.toHaveBeenCalled();
  });

  it("still works after the client was cancelled", async () => {
    mockDb.row("clientAccount", "c1").status = "CANCELLED";
    ok(await sendWebsiteMessage({ buildId: "b1", text: "Hi" }));
    expect(ok(await getWebsiteBuild("b1")).clientName).toBe("Ace");
  });

  it("a queue error doesn't lose the message", async () => {
    const error = jest.spyOn(console, "error").mockImplementation(() => {});
    enqueue.mockRejectedValue(new Error("queue"));
    ok(await sendWebsiteMessage({ buildId: "b1", text: "Hi" }));
    expect(rows.websiteMessage).toHaveLength(2);
    error.mockRestore();
  });
});

describe("stopWebsiteRun", () => {
  beforeEach(() => void addBuild("b1"));
  const status = () => mockDb.row("websiteMessage", "r1");

  it("a waiting reply is stopped at once", async () => {
    addReply("r1", "b1", { status: "QUEUED" });
    expect(await stopWebsiteRun("b1")).toEqual({ ok: true });
    expect(status()).toMatchObject({ status: "STOPPED", error: "Stopped.", finishedAt: expect.any(Date) });
    expect(broadcast).toHaveBeenCalledWith("website:b1", { type: "error", message: "Stopped." });
  });

  it("a running one is aborted, and the run writes the end itself", async () => {
    addReply("r1", "b1", { status: "RUNNING", startedAt: ago(1) });
    const { signal } = registerRun("r1");
    expect(await stopWebsiteRun("b1")).toEqual({ ok: true });
    expect(signal.aborted).toBe(true);
    expect(status().status).toBe("RUNNING");
    unregisterRun("r1");
  });

  it("a running one that isn't in this process is marked stopped", async () => {
    addReply("r1", "b1", { status: "RUNNING", startedAt: ago(1) });
    expect(await stopWebsiteRun("b1")).toEqual({ ok: true });
    expect(status()).toMatchObject({ status: "STOPPED", error: "Stopped." });
  });

  it("with nothing running it changes nothing, also not in another build", async () => {
    addBuild("b2");
    addReply("r1", "b1", { status: "DONE" });
    addReply("r2", "b2", { status: "QUEUED" });
    expect(await stopWebsiteRun("b1")).toEqual({ ok: true });
    expect([status().status, mockDb.row("websiteMessage", "r2").status]).toEqual(["DONE", "QUEUED"]);
  });
});

describe("listWebsiteBuilds", () => {
  const ids = async (input: { clientAccountId?: string; agencyId?: string }) => ok(await listWebsiteBuilds(input)).map((b) => b.id);

  it("lists every agency's builds, latest first, or one agency's or client's", async () => {
    addBuild("old", { updatedAt: ago(9) });
    addBuild("new", { agencyId: "agency_magnet", clientAccountId: "c2", stage: "homepage", title: "Bolt site", updatedAt: ago(1) });
    expect(await ids({})).toEqual(["new", "old"]);
    expect(await ids({ agencyId: "a1" })).toEqual(["old"]);
    expect(await ids({ clientAccountId: "c2" })).toEqual(["new"]);
    expect(await ids({ clientAccountId: "c2", agencyId: "a1" })).toEqual([]);
    expect(ok(await listWebsiteBuilds({ clientAccountId: "c2" }))).toEqual([
      { id: "new", title: "Bolt site", clientName: "Bolt", agencyName: "House", stage: "homepage", running: false, updatedAt: expect.any(String) },
    ]);
  });

  it("shows the client's name as it is now", async () => {
    addBuild("b1");
    mockDb.row("clientAccount", "c1").businessName = "Zeta";
    expect(ok(await listWebsiteBuilds({}))[0].clientName).toBe("Zeta");
  });

  it("stops at 50", async () => {
    for (let i = 0; i < 51; i++) addBuild(`b${i}`, { updatedAt: ago(i) });
    const list = await ids({});
    expect([list.length, list[0], list[49]]).toEqual([50, "b0", "b49"]);
  });

  it("running is true only for live replies; stuck ones are failed in one query per status", async () => {
    addBuild("live");
    addBuild("waiting");
    addBuild("stuck");
    addBuild("idle");
    addReply("r1", "live", { status: "RUNNING", startedAt: ago(2) });
    addReply("r2", "waiting", { status: "QUEUED" });
    addReply("r3", "stuck", { status: "RUNNING", startedAt: ago(31) });
    const list = ok(await listWebsiteBuilds({}));
    expect(Object.fromEntries(list.map((b) => [b.id, b.running]))).toEqual({ live: true, waiting: true, stuck: false, idle: false });
    expect(mockDb.row("websiteMessage", "r3").status).toBe("FAILED");
    expect(mockDb.calls.filter((c) => c.method.startsWith("update"))).toHaveLength(2);
  });
});

describe("searchWebsiteClients", () => {
  const names = async (input: Parameters<typeof searchWebsiteClients>[0]) => ok(await searchWebsiteClients(input)).map((c) => c.name);

  it("finds ACTIVE clients of every agency by part of the name, by name", async () => {
    addClient("c3", "Best Ace Roofing", "agency_magnet");
    expect(ok(await searchWebsiteClients({ query: "aCe" }))).toEqual([
      { id: "c1", name: "Ace", agencyName: "North Star" },
      { id: "c3", name: "Best Ace Roofing", agencyName: "House" },
    ]);
    expect(await names({ query: "gone" })).toEqual([]);
    expect(await names({})).toEqual(["Ace", "Best Ace Roofing", "Bolt"]);
    expect(await names({ agencyId: "agency_magnet" })).toEqual(["Best Ace Roofing", "Bolt"]);
  });

  it("gives one client by id, or an empty list", async () => {
    expect(await names({ clientAccountId: "c2" })).toEqual(["Bolt"]);
    expect(await names({ clientAccountId: "gone" })).toEqual([]);
    expect(await names({ clientAccountId: "nope" })).toEqual([]);
  });

  it("gives at most 20, and uses the first 100 characters", async () => {
    for (let i = 0; i < 25; i++) addClient(`x${i}`, `Extra ${i}`);
    expect(await names({ query: "Extra" })).toHaveLength(20);
    addClient("long", "y".repeat(100));
    expect(await names({ query: "y".repeat(150) })).toEqual(["y".repeat(100)]);
  });
});

describe("getWebsiteBuild", () => {
  it("shows who wrote what, the files without their bytes, and the usage with its cost", async () => {
    addBuild("b1", { stage: "homepage", stagingUrl: "https://ace.example.test/" });
    addBuild("b2");
    mockDb.add("websiteMessage", { id: "m1", buildId: "b1", role: "USER", content: "Go", createdById: "member", createdAt: ago(3) });
    addReply("r1", "b1", {
      status: "DONE", content: "Done", toolEvents: ["Writing a file…", 5], startedAt: ago(2), finishedAt: ago(1), createdAt: ago(2),
      inputTokens: 100, outputTokens: 20, cacheReadTokens: 5, cacheWriteTokens: 7, costUsd: 0.5, numTurns: 3,
    });
    const savedAt = ago(1);
    const file = { messageId: "r1", size: 3, mimeType: "image/png", data: "BYTES", createdAt: savedAt };
    mockDb.add("websiteFile", { ...file, id: "f1", buildId: "b1", name: "home.png" });
    mockDb.add("websiteFile", { ...file, id: "f2", buildId: "b2", messageId: "other", name: "else.png" });

    const view = ok(await getWebsiteBuild("b1"));
    const home = { id: "f1", name: "home.png", size: 3, createdAt: savedAt.toISOString() };
    expect(view).toEqual({
      // Its stored title is still "New chat": nobody has written yet when a build starts.
      id: "b1", title: "New build", clientName: "Ace", agencyName: "North Star", clientAccountId: "c1", stage: "homepage",
      stagingUrl: "https://ace.example.test/", running: false, updatedAt: expect.any(String), files: [home],
      messages: [
        { id: "m1", role: "USER", content: "Go", status: null, statusLines: [], error: null, files: [], usage: null, by: "member" },
        {
          id: "r1", role: "ASSISTANT", content: "Done", status: "DONE", statusLines: ["Writing a file…"], error: null, files: [home], by: null,
          usage: { tokens: 127, cacheReads: 5, inputTokens: 100, outputTokens: 20, cacheWrites: 7, steps: 3, seconds: 60, costUsd: 0.5 },
        },
      ],
    });
    const reads = mockDb.calls.filter((c) => c.model === "websiteFile");
    expect(reads.length).toBeGreaterThan(0);
    for (const r of reads) expect(r.args.select).not.toHaveProperty("data");
  });

  it("fails a stuck reply first", async () => {
    addBuild("b1");
    addReply("r1", "b1", { status: "RUNNING", startedAt: ago(31) });
    const view = ok(await getWebsiteBuild("b1"));
    expect(view.running).toBe(false);
    expect(view.messages[0]).toMatchObject({ status: "FAILED", error: STALE_RUN_ERROR });
  });

  it("is running while a reply is live", async () => {
    addBuild("b1");
    addReply("r1", "b1", { status: "QUEUED" });
    expect(ok(await getWebsiteBuild("b1")).running).toBe(true);
  });
});
