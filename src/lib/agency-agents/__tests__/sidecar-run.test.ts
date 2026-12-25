import { agentChannelFor, agentMcpUrl, parseLargeFiles, RunRefusedError, runAgencyAgent, AGENT_SIDECAR_TIMEOUT_MS } from "../sidecar-run";

jest.mock("@/lib/agents/skills/sidecar-request", () => ({
  sidecarPost: jest.fn(),
  sidecarRefusal: jest.requireActual("@/lib/agents/skills/sidecar-request").sidecarRefusal,
}));
import { sidecarPost } from "@/lib/agents/skills/sidecar-request";

const post = sidecarPost as jest.Mock;

function sse(frames: object[]): string {
  return frames.map((f) => `data: ${JSON.stringify(f)}\n\n`).join("");
}
function streamRes(text: string): Response {
  return new Response(text, { status: 200 });
}
const base = {
  runId: "r1",
  agencyId: "a1",
  chatId: "c1",
  agentKey: "assistant" as const,
  access: "AGENCY" as const,
  channel: "stable" as const,
  prompt: "hi",
  runToken: "tok",
};

const OLD = process.env.AGENT_MCP_URL;
beforeEach(() => {
  post.mockReset();
  process.env.AGENT_MCP_URL = "https://app.example.com/api/agent-mcp";
});
afterAll(() => {
  if (OLD === undefined) delete process.env.AGENT_MCP_URL;
  else process.env.AGENT_MCP_URL = OLD;
});

describe("agentChannelFor", () => {
  it("gives our team edge and every agency stable", () => {
    expect(agentChannelFor("TEAM")).toBe("edge");
    expect(agentChannelFor("AGENCY")).toBe("stable");
  });
});

describe("agentMcpUrl", () => {
  it("is null when unset or unsafe, the url otherwise", () => {
    expect(agentMcpUrl({})).toBeNull();
    expect(agentMcpUrl({ AGENT_MCP_URL: "not a url" })).toBeNull();
    expect(agentMcpUrl({ AGENT_MCP_URL: "http://evil.example/api/agent-mcp" })).toBeNull();
    expect(agentMcpUrl({ AGENT_MCP_URL: "http://localhost:3002/api/agent-mcp" })).toBe("http://localhost:3002/api/agent-mcp");
    expect(agentMcpUrl({ AGENT_MCP_URL: "https://x.example/api/agent-mcp" })).toBe("https://x.example/api/agent-mcp");
  });
});

describe("parseLargeFiles", () => {
  const ok = { name: "video.mp4", size: 1, sha256: "0123456789abcdef".repeat(4) };
  it("keeps only entries with an allowed name, a size from 1 to 500 MB and a hex sha256", () => {
    expect(
      parseLargeFiles([
        ok,
        { ...ok, size: 524_288_000 },
        { ...ok, size: 524_288_001 },
        { ...ok, size: 0 },
        { ...ok, size: 1.5 },
        { ...ok, size: "5" },
        { ...ok, sha256: "A".repeat(64) },
        { ...ok, sha256: "a".repeat(63) },
        { ...ok, name: ".hidden" },
        { ...ok, name: "a..b" },
        { ...ok, name: 7 },
        null,
        "x",
      ]),
    ).toEqual([ok, { ...ok, size: 524_288_000 }]);
  });

  it("drops extra keys, keeps at most 100 and gives [] for a non-array", () => {
    expect(parseLargeFiles([{ ...ok, driveUrl: "https://x" }])).toEqual([ok]);
    expect(parseLargeFiles(Array.from({ length: 150 }, (_, i) => ({ ...ok, name: `f${i}.zip` })))).toHaveLength(100);
    expect(parseLargeFiles(undefined)).toEqual([]);
    expect(parseLargeFiles({ name: "a" })).toEqual([]);
  });
});

describe("runAgencyAgent", () => {
  it("posts /agent with the body shape and the default timeout", async () => {
    post.mockResolvedValue(streamRes(sse([{ type: "done", runId: "r1", result: "ok", sessionId: "s", files: [], skipped: [] }])));
    await runAgencyAgent({ ...base, model: "haiku", resume: { sessionId: "s0", prompt: "again" } });
    const [path, body, , opts] = post.mock.calls[0];
    expect(path).toBe("/agent");
    expect(body).toEqual({
      runId: "r1",
      agencyId: "a1",
      chatId: "c1",
      agentKey: "assistant",
      access: "AGENCY",
      channel: "stable",
      prompt: "hi",
      resume: { sessionId: "s0", prompt: "again" },
      model: "haiku",
      mcp: { url: "https://app.example.com/api/agent-mcp", token: "tok" },
    });
    expect(opts.timeoutMs).toBe(AGENT_SIDECAR_TIMEOUT_MS);
    expect(AGENT_SIDECAR_TIMEOUT_MS).toBe(1_500_000);
  });

  it.each([
    ["AGENCY", "stable"],
    ["TEAM", "edge"],
  ] as const)("the body carries access %s with its channel", async (access, channel) => {
    post.mockResolvedValue(streamRes(sse([{ type: "done", runId: "r1", result: "ok", sessionId: "s", files: [], skipped: [] }])));
    await runAgencyAgent({ ...base, access, channel: agentChannelFor(access) });
    expect(post.mock.calls[0][1]).toMatchObject({ agentKey: "assistant", access, channel });
  });

  it("returns done's fields and calls onFrame for every frame", async () => {
    const frames = [
      { type: "started" },
      { type: "ping" },
      { type: "done", runId: "r1", result: "all good", sessionId: "s1", files: [{ name: "a.md", size: 1, base64: "eA==" }], skipped: [{ name: "b", reason: "big" }] },
    ];
    post.mockResolvedValue(streamRes(sse(frames)));
    const seen: object[] = [];
    const r = await runAgencyAgent({ ...base, onFrame: (f) => seen.push(f) });
    expect(r).toEqual({
      result: "all good",
      sessionId: "s1",
      files: [{ name: "a.md", size: 1, base64: "eA==" }],
      skipped: [{ name: "b", reason: "big" }],
      largeFiles: [],
    });
    expect(seen).toHaveLength(3);
  });

  it("done frame largeFiles are parsed", async () => {
    const good = { name: "site-audit.zip", size: 12_000_000, sha256: "a".repeat(64) };
    post.mockResolvedValue(
      streamRes(sse([{ type: "done", runId: "r1", result: "ok", sessionId: "s", files: [], skipped: [], largeFiles: [good, { ...good, name: "../x" }] }])),
    );
    expect((await runAgencyAgent(base)).largeFiles).toEqual([good]);
    post.mockResolvedValue(streamRes(sse([{ type: "done", runId: "r1", result: "ok", sessionId: "s", files: [], skipped: [] }])));
    expect((await runAgencyAgent(base)).largeFiles).toEqual([]);
  });

  it("takes the result from done, not from an earlier error result frame (resume fallback)", async () => {
    post.mockResolvedValue(
      streamRes(
        sse([
          { type: "system", subtype: "init", session_id: "old" },
          { type: "result", subtype: "error_during_execution", is_error: true, result: "no such session", session_id: "old" },
          { type: "system", subtype: "init", session_id: "new" },
          { type: "done", runId: "r1", result: "fresh answer", sessionId: "new", files: [], skipped: [] },
        ]),
      ),
    );
    const r = await runAgencyAgent(base);
    expect(r.result).toBe("fresh answer");
    expect(r.sessionId).toBe("new");
  });

  it("throws the error frame's message", async () => {
    post.mockResolvedValue(streamRes(sse([{ type: "error", runId: "r1", message: "boom" }])));
    await expect(runAgencyAgent(base)).rejects.toThrow("boom");
  });

  it.each([
    [409, "This chat is already running"],
    [503, "The agent runner isn't configured"],
  ])("throws the refusal text on %s", async (status, text) => {
    post.mockResolvedValue(new Response(JSON.stringify({ error: "x" }), { status }));
    await expect(runAgencyAgent(base)).rejects.toThrow(text);
  });

  it.each([
    // claude-sidecar src/agent/route.ts and turn.ts: no skills version holds the agent for this level.
    [400, '{"error":"agent not available"}', "agent not available"],
    [400, '{"error":"bad prompt"}', "Sidecar responded 400"],
    [400, "not json", "Sidecar responded 400"],
    [500, '{"error":"agent not available"}', "Sidecar responded 500"],
    [409, "{}", "This chat is already running"],
    [429, "{}", "The Claude Code sidecar is busy (rate limit)"],
  ])("a %s answer %s is a refusal: the run never started", async (status, body, text) => {
    post.mockResolvedValue(new Response(body, { status }));
    const err = await runAgencyAgent(base).catch((e) => e);
    expect(err).toBeInstanceOf(RunRefusedError);
    expect(err.message.trim()).toBe(text);
  });

  it("an error in the stream is not a refused answer", async () => {
    post.mockResolvedValue(streamRes(sse([{ type: "error", runId: "r1", message: "boom" }])));
    expect(await runAgencyAgent(base).catch((e) => e)).not.toBeInstanceOf(RunRefusedError);
  });

  it("throws the busy text on 429", async () => {
    post.mockResolvedValue(new Response("{}", { status: 429, headers: { "retry-after": "5" } }));
    await expect(runAgencyAgent(base)).rejects.toThrow(/busy/);
  });

  it("throws when the stream ends without a result", async () => {
    post.mockResolvedValue(streamRes(sse([{ type: "started" }])));
    await expect(runAgencyAgent(base)).rejects.toThrow("Sidecar stream ended without a result");
  });

  it("throws before any POST when the MCP URL is not configured", async () => {
    delete process.env.AGENT_MCP_URL;
    await expect(runAgencyAgent(base)).rejects.toThrow("Agent MCP URL not configured");
    expect(post).not.toHaveBeenCalled();
  });

  it("maps a timeout to 'Sidecar call timed out'", async () => {
    const e = new Error("t");
    e.name = "TimeoutError";
    post.mockRejectedValue(e);
    await expect(runAgencyAgent(base)).rejects.toThrow("Sidecar call timed out");
    // Even when the caller's signal was aborted too: the timeout fired first.
    const ac = new AbortController();
    ac.abort();
    await expect(runAgencyAgent({ ...base, signal: ac.signal })).rejects.toThrow("Sidecar call timed out");
  });

  it("maps the caller's own abort to 'Sidecar call cancelled', not a timeout", async () => {
    const ac = new AbortController();
    post.mockImplementation(async () => {
      ac.abort();
      throw new DOMException("This operation was aborted", "AbortError");
    });
    await expect(runAgencyAgent({ ...base, signal: ac.signal })).rejects.toThrow("Sidecar call cancelled");
  });

  it("an AbortError while the caller's signal is not aborted came from the timeout", async () => {
    const ac = new AbortController();
    post.mockRejectedValue(new DOMException("This operation was aborted", "AbortError"));
    await expect(runAgencyAgent({ ...base, signal: ac.signal })).rejects.toThrow("Sidecar call timed out");
    await expect(runAgencyAgent(base)).rejects.toThrow("Sidecar call timed out");
  });
});
