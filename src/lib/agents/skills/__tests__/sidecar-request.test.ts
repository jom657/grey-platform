import crypto from "node:crypto";
import { sidecarConfig, sidecarConfigured, sidecarGet, sidecarPost, sidecarRefusal, signSidecarRequest } from "../sidecar-request";

const realFetch = global.fetch;
afterEach(() => {
  global.fetch = realFetch;
  delete process.env.CLAUDE_SIDECAR_URL;
  delete process.env.CLAUDE_SIDECAR_TOKEN;
});

describe("sidecarConfig", () => {
  it("accepts https and a local http sidecar, refuses a remote http one", () => {
    expect(sidecarConfig({ CLAUDE_SIDECAR_URL: "https://api.example.com/", CLAUDE_SIDECAR_TOKEN: "t" })).toEqual({ url: "https://api.example.com", token: "t" });
    expect(sidecarConfig({ CLAUDE_SIDECAR_URL: "http://localhost:8787", CLAUDE_SIDECAR_TOKEN: "t" })?.url).toBe("http://localhost:8787");
    expect(() => sidecarConfig({ CLAUDE_SIDECAR_URL: "http://api.example.com", CLAUDE_SIDECAR_TOKEN: "t" })).toThrow(/must use https/);
    expect(sidecarConfigured({ CLAUDE_SIDECAR_URL: "http://api.example.com", CLAUDE_SIDECAR_TOKEN: "t" })).toBe(false);
  });

  it("is null without a URL or a token", () => {
    expect(sidecarConfig({ CLAUDE_SIDECAR_URL: "https://api.example.com" })).toBeNull();
    expect(sidecarConfig({ CLAUDE_SIDECAR_TOKEN: "t" })).toBeNull();
  });
});

describe("sidecarPost", () => {
  it("sends the bearer and a signature the sidecar can verify over the exact body", async () => {
    process.env.CLAUDE_SIDECAR_URL = "https://api.example.com";
    process.env.CLAUDE_SIDECAR_TOKEN = "platform-secret";
    const fetchMock = jest.fn(async (..._a: unknown[]) => new Response("{}", { status: 200 }));
    global.fetch = fetchMock as unknown as typeof fetch;
    await sidecarPost("/run", { runId: "r1", prompt: "p" }, new Date("2026-12-07T00:00:00Z"));

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit & { headers: Record<string, string>; body: string }];
    // The platform's own endpoint on the shared sidecar; the signature covers that path.
    expect(url).toBe("https://api.example.com/platform/run");
    const h = init.headers;
    expect(h.Authorization).toBe("Bearer platform-secret");
    expect(h["X-Sidecar-Timestamp"]).toBe(String(Date.UTC(2026, 11, 7) / 1000));
    expect(h["X-Sidecar-Nonce"]).toMatch(/^[0-9a-f]{32}$/);
    // Same formula as claude-sidecar src/callers.ts.
    const bodyHash = crypto.createHash("sha256").update(init.body).digest("hex");
    const expected = crypto
      .createHmac("sha256", "platform-secret")
      .update(`${h["X-Sidecar-Timestamp"]}\n${h["X-Sidecar-Nonce"]}\nPOST\n/platform/run\n${bodyHash}`)
      .digest("hex");
    expect(h["X-Sidecar-Signature"]).toBe(expected);
    expect(signSidecarRequest("platform-secret", h["X-Sidecar-Timestamp"], h["X-Sidecar-Nonce"], "POST", "/platform/run", init.body + " ")).not.toBe(expected);
  });

  it("uses a new nonce each time", async () => {
    process.env.CLAUDE_SIDECAR_URL = "https://api.example.com";
    process.env.CLAUDE_SIDECAR_TOKEN = "s";
    const fetchMock = jest.fn(async (..._a: unknown[]) => new Response("{}"));
    global.fetch = fetchMock as unknown as typeof fetch;
    await sidecarPost("/run", {});
    await sidecarPost("/run", {});
    const nonce = (i: number) => (fetchMock.mock.calls[i][1] as { headers: Record<string, string> }).headers["X-Sidecar-Nonce"];
    expect(nonce(0)).not.toBe(nonce(1));
  });

  it("passes an AbortSignal only when timeoutMs or signal is given", async () => {
    process.env.CLAUDE_SIDECAR_URL = "https://api.example.com";
    process.env.CLAUDE_SIDECAR_TOKEN = "s";
    const fetchMock = jest.fn(async (..._a: unknown[]) => new Response("{}"));
    global.fetch = fetchMock as unknown as typeof fetch;
    const sig = (i: number) => (fetchMock.mock.calls[i][1] as RequestInit).signal;
    await sidecarPost("/run", {});
    expect(sig(0)).toBeUndefined();
    await sidecarPost("/run", {}, new Date(), { timeoutMs: 5000 });
    expect(sig(1)).toBeInstanceOf(AbortSignal);
    const ctl = new AbortController();
    await sidecarPost("/run", {}, new Date(), { signal: ctl.signal });
    expect(sig(2)!.aborted).toBe(false);
    ctl.abort();
    expect(sig(2)!.aborted).toBe(true);
  });

  it("refuses to send to a remote http URL or without settings", async () => {
    const fetchMock = jest.fn();
    global.fetch = fetchMock as unknown as typeof fetch;
    await expect(sidecarPost("/run", {})).rejects.toThrow(/not configured/);
    process.env.CLAUDE_SIDECAR_URL = "http://api.example.com";
    process.env.CLAUDE_SIDECAR_TOKEN = "s";
    await expect(sidecarPost("/run", {})).rejects.toThrow(/must use https/);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("sidecarGet", () => {
  it("sends a GET with the bearer and a signature over GET, the path and an empty body", async () => {
    process.env.CLAUDE_SIDECAR_URL = "https://api.example.com";
    process.env.CLAUDE_SIDECAR_TOKEN = "platform-secret";
    const fetchMock = jest.fn(async (..._a: unknown[]) => new Response("bytes", { status: 200 }));
    global.fetch = fetchMock as unknown as typeof fetch;
    await sidecarGet("/agent-files/m1/report%20v2.pdf");

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit & { headers: Record<string, string> }];
    expect(url).toBe("https://api.example.com/platform/agent-files/m1/report%20v2.pdf");
    expect(init.method).toBe("GET");
    expect(init.body).toBeUndefined();
    const h = init.headers;
    expect(h.Authorization).toBe("Bearer platform-secret");
    expect(h["Content-Type"]).toBeUndefined();
    const emptyHash = crypto.createHash("sha256").update("").digest("hex");
    const expected = crypto
      .createHmac("sha256", "platform-secret")
      .update(`${h["X-Sidecar-Timestamp"]}
${h["X-Sidecar-Nonce"]}
GET
/platform/agent-files/m1/report%20v2.pdf
${emptyHash}`)
      .digest("hex");
    expect(h["X-Sidecar-Signature"]).toBe(expected);
  });

  it("passes the caller's signal and a timeout, and refuses without settings", async () => {
    const fetchMock = jest.fn(async (..._a: unknown[]) => new Response(""));
    global.fetch = fetchMock as unknown as typeof fetch;
    await expect(sidecarGet("/agent-files/a/b")).rejects.toThrow(/not configured/);
    expect(fetchMock).not.toHaveBeenCalled();
    process.env.CLAUDE_SIDECAR_URL = "https://api.example.com";
    process.env.CLAUDE_SIDECAR_TOKEN = "s";
    const ctl = new AbortController();
    await sidecarGet("/agent-files/a/b", { signal: ctl.signal, timeoutMs: 600_000 });
    const sig = (fetchMock.mock.calls[0][1] as RequestInit).signal!;
    expect(sig.aborted).toBe(false);
    ctl.abort();
    expect(sig.aborted).toBe(true);
  });
});

describe("sidecarRefusal", () => {
  it("explains a rate limit and a refused credential", () => {
    expect(sidecarRefusal(new Response("", { status: 429, headers: { "retry-after": "12" } }))).toBe(
      "The Claude Code sidecar is busy (rate limit); try again in 12s",
    );
    expect(sidecarRefusal(new Response("", { status: 401 }))).toMatch(/refused this app's credentials/);
  });
});
