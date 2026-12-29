/** @jest-environment node */
/** One build step, from the queue to the saved reply. The builder is a stand-in; the database is in memory. */
import { createFakeDb } from "./fake-db";

const mockDb = createFakeDb();
jest.mock("@/lib/prisma", () => ({ __esModule: true, default: mockDb.client }));
const broadcast = jest.fn();
jest.mock("@/lib/agents/skills/run-broadcaster", () => ({ broadcastRunEvent: (...a: unknown[]) => broadcast(...a) }));

import { abortRun } from "@/lib/agency-agents/run-registry";
import { STALE_QUEUED_ERROR, STALE_RUN_ERROR } from "@/lib/agency-agents/run-shared";
import { RunRefusedError } from "@/lib/agency-agents/sidecar-run";
import { WEBSITE_BUILDER_NOT_AVAILABLE, type BuilderRequest, type BuilderResult } from "../builder-run";
import { failStaleReplies } from "../read";
import { runWebsiteMessage } from "../run";

/** `access` is not a choice the builder's client takes, but it is part of what the run passes on. */
type Options = Omit<BuilderRequest, "access"> & { access?: "TEAM"; onFrame?: (f: object) => void; signal?: AbortSignal };
const { rows } = mockDb;
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000);
const reply = () => mockDb.row("websiteMessage", "m2");
const build = () => mockDb.row("websiteBuild", "b1");
const file = (name: string, text = "x") => ({ name, size: text.length, base64: Buffer.from(text).toString("base64") });

function result(over: Partial<BuilderResult> = {}): BuilderResult {
  return { result: "The homepage is ready.", sessionId: "sess-2", files: [], skipped: [], stage: null, stagingUrl: null, ...over };
}
const run = jest.fn<Promise<BuilderResult>, [Options]>();

let error: jest.SpyInstance;
beforeEach(() => {
  mockDb.clear();
  jest.clearAllMocks();
  error = jest.spyOn(console, "error").mockImplementation(() => {});
  run.mockReset().mockResolvedValue(result());
  mockDb.add("agency", { id: "a1", name: "North Star", agentPlaybook: null });
  mockDb.add("agency", { id: "a2", name: "Other Agency", agentPlaybook: null });
  const client = { website: null, phone: null, address: null, serviceArea: null, brain: null, status: "ACTIVE" };
  mockDb.add("clientAccount", { ...client, id: "c1", agencyId: "a1", businessName: "Ace" });
  mockDb.add("clientAccount", { ...client, id: "c2", agencyId: "a2", businessName: "Other Agency Client" });
  mockDb.add("user", { id: "u1", name: "Ana", email: "ana@example.test", role: "MEMBER", isActive: true });
  mockDb.add("websiteBuild", {
    id: "b1", agencyId: "a1", clientAccountId: "c1", slug: "ace-abc123", title: "Build", createdById: "u1",
    stage: "homepage", stagingUrl: "https://old.example.test/",
  });
  mockDb.add("websiteMessage", { id: "m0", buildId: "b1", role: "USER", content: "Start a site", createdById: "u1", createdAt: ago(20) });
  mockDb.add("websiteMessage", { id: "r0", buildId: "b1", role: "ASSISTANT", content: "Which services?", status: "DONE", createdAt: ago(19) });
  mockDb.add("websiteMessage", { id: "m1", buildId: "b1", role: "USER", content: "Three service pages", createdById: "u1", createdAt: ago(2) });
  mockDb.add("websiteMessage", { id: "m2", buildId: "b1", role: "ASSISTANT", status: "QUEUED", createdAt: ago(1) });
});
afterEach(() => error.mockRestore());

describe("what the builder gets", () => {
  it("sends this client's file and the writer's name", async () => {
    await runWebsiteMessage("m2", { run });
    expect(run.mock.calls[0][0]).toMatchObject({ access: "TEAM", user: { name: "Ana", role: "MEMBER" }, client: { slug: "ace-abc123" } });
    expect(run.mock.calls[0][0].client.file).toContain("# Ace");
    expect(run.mock.calls[0][0].client.file).not.toContain("Other Agency Client");
  });

  it("names the client and the writer first, then the conversation, and resumes nothing in a new build", async () => {
    await runWebsiteMessage("m2", { run });
    const sent = run.mock.calls[0][0];
    expect(sent).toMatchObject({ runId: "m2", buildId: "b1", agencyId: "a1", clientAccountId: "c1" });
    expect(sent.prompt).toBe(
      "This is a website build for Ace. The message is from Ana.\n\nUser: Start a site\n\nAgent: Which services?\n\nUser: Three service pages",
    );
    expect(sent.resume).toBeUndefined();
  });

  it("resumes the builder's session with only the new text", async () => {
    build().sessionId = "sess-1";
    await runWebsiteMessage("m2", { run });
    expect(run.mock.calls[0][0].resume).toEqual({ sessionId: "sess-1", prompt: "Three service pages" });
  });
});

describe("a finished step", () => {
  it("saves the reply, its files, the session, the stage and the link", async () => {
    run.mockImplementation(async (o) => {
      expect(reply()).toMatchObject({ status: "RUNNING", startedAt: expect.any(Date) });
      o.onFrame?.({ type: "assistant", message: { content: [{ type: "tool_use", name: "Write" }] } });
      return result({
        files: [file("home.png", "png"), file("../bad.md"), file("home.png", "again")],
        skipped: [{ name: "video.mp4", reason: "too large" }],
        stage: "motion",
        stagingUrl: "https://new.example.test/",
      });
    });
    await runWebsiteMessage("m2", { run });
    expect(reply()).toMatchObject({ status: "DONE", content: "The homepage is ready.", error: null, finishedAt: expect.any(Date) });
    expect(reply().toolEvents).toEqual(["Writing a file…", "File not saved: video.mp4", "File not saved: ../bad.md (name not allowed)"]);
    expect(build()).toMatchObject({ sessionId: "sess-2", stage: "motion", stagingUrl: "https://new.example.test/" });
    expect(rows.websiteFile).toEqual([
      expect.objectContaining({ buildId: "b1", messageId: "m2", name: "home.png", size: 3, mimeType: "image/png", data: new Uint8Array(Buffer.from("png")) }),
    ]);
    expect(broadcast.mock.calls.every(([channel]) => channel === "website:b1")).toBe(true);
    expect(broadcast.mock.calls.map(([, e]) => e)).toEqual([
      { type: "status", text: "Starting…" },
      { type: "status", text: "Writing a file…" },
      { type: "done", messageId: "m2" },
    ]);
  });

  it("keeps the stage, the link and the session when the builder sends none", async () => {
    build().sessionId = "sess-1";
    run.mockResolvedValue(result({ sessionId: null }));
    await runWebsiteMessage("m2", { run });
    expect(reply().status).toBe("DONE");
    expect(build()).toMatchObject({ stage: "homepage", stagingUrl: "https://old.example.test/", sessionId: "sess-1" });
  });

  it("saves the text so far while it runs", async () => {
    run.mockImplementation(async (o) => {
      o.onFrame?.({ type: "assistant", message: { content: [{ type: "text", text: "Working on it" }] } });
      await new Promise((r) => setTimeout(r, 20));
      expect(reply()).toMatchObject({ status: "RUNNING", content: "Working on it" });
      return result();
    });
    let t = Date.now();
    await runWebsiteMessage("m2", { run, now: () => new Date((t += 5_000)) });
    expect(reply()).toMatchObject({ status: "DONE", content: "The homepage is ready." });
  });

  it("keeps the lines about files that weren't saved after more status lines than are stored", async () => {
    run.mockImplementation(async (o) => {
      for (let i = 0; i < 250; i++) o.onFrame?.({ type: "assistant", message: { content: [{ type: "tool_use", name: "Write" }] } });
      return result({ files: [file("../bad.md")], skipped: [{ name: "video.mp4", reason: "too large" }] });
    });
    await runWebsiteMessage("m2", { run });
    const lines = reply().toolEvents as string[];
    expect(lines).toHaveLength(200);
    expect(lines.slice(-3)).toEqual(["Writing a file…", "File not saved: video.mp4", "File not saved: ../bad.md (name not allowed)"]);
  });

  it("cuts a reply that is too long", async () => {
    run.mockResolvedValue(result({ result: "x".repeat(100_001) }));
    await runWebsiteMessage("m2", { run });
    expect(reply().content).toBe(`${"x".repeat(100_000)}\n\n[Reply shortened]`);
  });
});

describe("a reply that ended meanwhile", () => {
  const saveNothing = () => {
    expect(rows.websiteFile).toEqual([]);
    expect(build()).toMatchObject({ stage: "homepage", stagingUrl: "https://old.example.test/", sessionId: null });
    expect(rows.notification).toEqual([]);
    expect(broadcast.mock.calls.map(([, e]) => (e as { type: string }).type)).not.toContain("done");
  };
  const full = () => result({ files: [file("home.png")], stage: "launch", stagingUrl: "https://new.example.test/" });

  it.each(["STOPPED", "FAILED"])("stays %s and saves no file, session, stage, link or partial text", async (status) => {
    run.mockImplementation(async (o) => {
      Object.assign(reply(), { status, error: "ended" });
      o.onFrame?.({ type: "assistant", message: { content: [{ type: "text", text: "Late text" }] } });
      return full();
    });
    let t = Date.now();
    await runWebsiteMessage("m2", { run, now: () => new Date((t += 5_000)) });
    expect(reply()).toMatchObject({ status, error: "ended", content: "" });
    saveNothing();
  });

  it("is STOPPED when Stop aborts the run, also when the answer had just come in", async () => {
    run.mockImplementation(async () => {
      expect(abortRun("m2")).toBe(true);
      return full();
    });
    await runWebsiteMessage("m2", { run });
    expect(reply()).toMatchObject({ status: "STOPPED", error: "Stopped." });
    saveNothing();
    expect(broadcast).toHaveBeenLastCalledWith("website:b1", { type: "error", message: "Stopped." });
    expect(abortRun("m2")).toBe(false); // unregistered
  });

  it("isn't run when Stop came just after it was taken, before it could be aborted", async () => {
    const take = mockDb.client.websiteMessage.updateMany.getMockImplementation()!;
    mockDb.client.websiteMessage.updateMany.mockImplementationOnce(async (args) => {
      const taken = await take(args);
      expect(abortRun("m2")).toBe(false); // not registered yet, so Stop marks it itself
      Object.assign(reply(), { status: "STOPPED", error: "Stopped." });
      return taken;
    });
    await runWebsiteMessage("m2", { run });
    expect(run).not.toHaveBeenCalled();
    expect(reply()).toMatchObject({ status: "STOPPED", error: "Stopped." });
    expect(broadcast).not.toHaveBeenCalled();
    expect(rows.notification).toEqual([]);
    expect(abortRun("m2")).toBe(false); // unregistered
  });

  it.each(["RUNNING", "STOPPED", "FAILED", "DONE"])("a reply already %s isn't run again", async (status) => {
    reply().status = status;
    await runWebsiteMessage("m2", { run });
    expect(run).not.toHaveBeenCalled();
    expect(reply().status).toBe(status);
  });

  it("two workers with the same reply run it once", async () => {
    await Promise.all([runWebsiteMessage("m2", { run }), runWebsiteMessage("m2", { run })]);
    expect(run).toHaveBeenCalledTimes(1);
  });
});

describe("a failed step", () => {
  it.each([
    ["the builder isn't there", new RunRefusedError(WEBSITE_BUILDER_NOT_AVAILABLE), "The website builder isn't connected yet."],
    ["the runner isn't set up", new Error("Claude Code sidecar not configured"), "The agent runner isn't available right now. Please try again later."],
    ["it took too long", new Error("Sidecar call timed out"), "The agent took too long and was stopped."],
    ["anything else", new Error("secret detail at 10.0.0.1"), "Something went wrong. Please try again."],
  ])("%s: a fixed text for the chat, the raw error only in the log", async (_case, err, text) => {
    run.mockRejectedValue(err);
    await runWebsiteMessage("m2", { run });
    expect(reply()).toMatchObject({ status: "FAILED", error: text });
    expect(broadcast).toHaveBeenLastCalledWith("website:b1", { type: "error", message: text });
    expect(error).toHaveBeenCalledWith(expect.any(String), err);
    expect(build().stage).toBe("homepage");
  });

  it.each([
    ["switched off", { isActive: false }],
    ["now an agency user", { role: "AGENCY" }],
    ["now a client", { role: "CLIENT" }],
  ])("the writer is %s: the builder isn't called and they get no notice", async (_case, change) => {
    Object.assign(mockDb.row("user", "u1"), change);
    await runWebsiteMessage("m2", { run });
    expect(run).not.toHaveBeenCalled();
    expect(reply()).toMatchObject({ status: "FAILED", error: "The person who sent this message can't use Websites any more." });
    expect(rows.notification).toEqual([]);
  });

  it("the writer was deleted: the builder isn't called", async () => {
    rows.user.length = 0;
    await runWebsiteMessage("m2", { run });
    expect(run).not.toHaveBeenCalled();
    expect(reply().error).toBe("The person who sent this message can't use Websites any more.");
  });
});

describe("the writer's notice", () => {
  const notice = { userId: "u1", type: "CUSTOM", message: "Ace", linkUrl: "/websites/b1" };

  it("one when the reply is ready", async () => {
    await runWebsiteMessage("m2", { run });
    expect(rows.notification).toEqual([expect.objectContaining({ ...notice, title: "Website reply ready" })]);
  });

  it("one when it failed", async () => {
    run.mockRejectedValue(new Error("boom"));
    await runWebsiteMessage("m2", { run });
    expect(rows.notification).toEqual([expect.objectContaining({ ...notice, title: "Website reply failed" })]);
  });

  it("goes to whoever wrote this message, not to who started the build", async () => {
    mockDb.add("user", { id: "u2", name: "Ben", email: "ben@example.test", role: "ADMIN", isActive: true });
    mockDb.row("websiteMessage", "m1").createdById = "u2";
    await runWebsiteMessage("m2", { run });
    expect(run.mock.calls[0][0].user).toEqual({ name: "Ben", role: "ADMIN" });
    expect(rows.notification.map((n) => n.userId)).toEqual(["u2"]);
  });

  it("none for someone who became an agency user while it ran", async () => {
    run.mockImplementation(async () => {
      mockDb.row("user", "u1").role = "AGENCY";
      return result();
    });
    await runWebsiteMessage("m2", { run });
    expect(reply().status).toBe("DONE");
    expect(rows.notification).toEqual([]);
  });

  it("one that can't be saved leaves the reply as it is", async () => {
    mockDb.client.notification.create.mockRejectedValueOnce(new Error("no notice"));
    await expect(runWebsiteMessage("m2", { run })).resolves.toBeUndefined();
    expect(reply().status).toBe("DONE");
    expect(error).toHaveBeenCalled();
  });
});

describe("usage", () => {
  const spent = { type: "result", modelUsage: { opus: { inputTokens: 100, outputTokens: 20, cacheReadInputTokens: 5, cacheCreationInputTokens: 7 } }, total_cost_usd: 0.5, num_turns: 3 };

  it.each([
    ["finished", async () => result()],
    ["failed", async () => Promise.reject(new Error("boom"))],
    ["ended elsewhere", async () => (Object.assign(reply(), { status: "STOPPED" }), result())],
  ])("a %s run writes one event with source website and no AgentUsage row", async (_case, end) => {
    run.mockImplementation(async (o) => {
      o.onFrame?.(spent);
      return end();
    });
    await runWebsiteMessage("m2", { run });
    expect(rows.aiUsageEvent).toEqual([
      expect.objectContaining({ source: "website", agencyId: "a1", clientAccountId: "c1", agentKey: null, chatMessageId: null, inputTokens: 100, costUsd: 0.5 }),
    ]);
    expect(rows.agentUsage).toEqual([]);
  });

  it("is on the reply too", async () => {
    run.mockImplementation(async (o) => (o.onFrame?.(spent), result()));
    await runWebsiteMessage("m2", { run });
    expect(reply()).toMatchObject({ inputTokens: 100, outputTokens: 20, cacheReadTokens: 5, cacheWriteTokens: 7, costUsd: 0.5, numTurns: 3 });
  });
});

describe("failStaleReplies", () => {
  it("fails a reply RUNNING for 31 minutes and one QUEUED for over 2 hours, in these builds only", async () => {
    Object.assign(reply(), { status: "RUNNING", startedAt: ago(31) });
    mockDb.add("websiteMessage", { id: "w", buildId: "b2", role: "ASSISTANT", status: "QUEUED", createdAt: ago(121) });
    mockDb.add("websiteMessage", { id: "other", buildId: "b3", role: "ASSISTANT", status: "RUNNING", startedAt: ago(31), createdAt: ago(31) });
    await failStaleReplies(["b1", "b2"]);
    expect(reply()).toMatchObject({ status: "FAILED", error: STALE_RUN_ERROR });
    expect(mockDb.row("websiteMessage", "w")).toMatchObject({ status: "FAILED", error: STALE_QUEUED_ERROR });
    expect(mockDb.row("websiteMessage", "other").status).toBe("RUNNING");
    expect(broadcast.mock.calls).toEqual([
      ["website:b1", { type: "error", message: STALE_RUN_ERROR }],
      ["website:b2", { type: "error", message: STALE_QUEUED_ERROR }],
    ]);
  });

  it("leaves a reply that is still in time", async () => {
    Object.assign(reply(), { status: "RUNNING", startedAt: ago(29) });
    mockDb.add("websiteMessage", { id: "w", buildId: "b1", role: "ASSISTANT", status: "QUEUED", createdAt: ago(119) });
    await failStaleReplies(["b1"]);
    expect([reply().status, mockDb.row("websiteMessage", "w").status]).toEqual(["RUNNING", "QUEUED"]);
  });
});
