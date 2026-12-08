import { agentChannelFor, agentMcpUrl, runAgencyAgent, AGENT_SIDECAR_TIMEOUT_MS } from "../sidecar-run";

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
  agentKey: "seo" as const,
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
  it("maps HOUSE to edge and others to stable", () => {
    expect(agentChannelFor({ kind: "HOUSE" })).toBe("edge");
    expect(agentChannelFor({ kind: "AGENCY" })).toBe("stable");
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
      agentKey: "seo",
      channel: "stable",
      prompt: "hi",
      resume: { sessionId: "s0", prompt: "again" },
      model: "haiku",
      mcp: { url: "https://app.example.com/api/agent-mcp", token: "tok" },
    });
    expect(opts.timeoutMs).toBe(AGENT_SIDECAR_TIMEOUT_MS);
    expect(AGENT_SIDECAR_TIMEOUT_MS).toBe(1_500_000);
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
    });
    expect(seen).toHaveLength(3);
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
