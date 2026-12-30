import { RunRefusedError } from "@/lib/agency-agents/sidecar-run";
import { runWebsiteBuilder, WEBSITE_BUILDER_NOT_AVAILABLE, WEBSITE_BUILDER_TIMEOUT_MS } from "../builder-run";
import { isWebsiteStage, safeStagingUrl, STAGE_LABELS, WEBSITE_STAGES } from "../stages";

jest.mock("@/lib/agents/skills/sidecar-request", () => ({
  sidecarPost: jest.fn(),
  sidecarRefusal: jest.requireActual("@/lib/agents/skills/sidecar-request").sidecarRefusal,
}));
import { sidecarPost } from "@/lib/agents/skills/sidecar-request";

const post = sidecarPost as jest.Mock;

function streamRes(frames: object[]): Response {
  return new Response(frames.map((f) => `data: ${JSON.stringify(f)}\n\n`).join(""), { status: 200 });
}
const done = { type: "done", result: "built", sessionId: "s1", files: [], skipped: [] };
const base = {
  runId: "r1",
  buildId: "b1",
  agencyId: "a1",
  clientAccountId: "c1",
  user: { name: "Ana", role: "MEMBER" as const },
  client: { slug: "acme-roofing", file: "# Acme Roofing" },
  prompt: "start",
};

/** One run whose done frame also carries `extra`. */
async function runWith(extra: object) {
  post.mockResolvedValue(streamRes([{ ...done, ...extra }]));
  return runWebsiteBuilder(base);
}

let log: jest.SpyInstance;
beforeEach(() => {
  post.mockReset();
  log = jest.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(() => log.mockRestore());

describe("the request", () => {
  it("posts /website with access TEAM, who wrote it and the client file, and nothing else", async () => {
    await runWith({});
    const [path, body, , opts] = post.mock.calls[0];
    expect(path).toBe("/website");
    expect(body).toStrictEqual({ ...base, access: "TEAM" });
    expect(opts).toStrictEqual({ timeoutMs: 1_500_000 });
    expect(WEBSITE_BUILDER_TIMEOUT_MS).toBe(1_500_000);
  });

  it("sends resume, the caller's signal and time limit when given", async () => {
    post.mockResolvedValue(streamRes([done]));
    const signal = new AbortController().signal;
    await runWebsiteBuilder({ ...base, resume: { sessionId: "s0", prompt: "again" }, signal, timeoutMs: 5 });
    const [, body, , opts] = post.mock.calls[0];
    expect(body).toStrictEqual({ ...base, access: "TEAM", resume: { sessionId: "s0", prompt: "again" } });
    expect(opts).toStrictEqual({ timeoutMs: 5, signal });
  });

  it("leaves out extra properties of the objects it is given", async () => {
    post.mockResolvedValue(streamRes([done]));
    await runWebsiteBuilder({
      ...base,
      user: { ...base.user, userId: "u1" },
      client: { ...base.client, id: "x" },
      runToken: "tok",
    } as Parameters<typeof runWebsiteBuilder>[0]);
    expect(post.mock.calls[0][1]).toStrictEqual({ ...base, access: "TEAM" });
  });
});

describe("the answer", () => {
  it("returns the done frame's fields with the stage and link, and calls onFrame for every frame", async () => {
    const files = [{ name: "brief.md", size: 1, base64: "eA==" }];
    const skipped = [{ name: "b", reason: "big" }];
    post.mockResolvedValue(
      streamRes([{ type: "started" }, { ...done, files, skipped, build: { stage: "homepage", stagingUrl: "https://acme.example.com/preview" } }]),
    );
    const seen: object[] = [];
    expect(await runWebsiteBuilder({ ...base, onFrame: (f) => seen.push(f) })).toStrictEqual({
      result: "built",
      sessionId: "s1",
      files,
      skipped,
      stage: "homepage",
      stagingUrl: "https://acme.example.com/preview",
    });
    expect(seen).toHaveLength(2);
  });

  it("has no stage or link when the done frame has no build", async () => {
    post.mockResolvedValue(streamRes([{ type: "done", result: "ok" }]));
    expect(await runWebsiteBuilder(base)).toStrictEqual({ result: "ok", sessionId: null, files: [], skipped: [], stage: null, stagingUrl: null });
  });

  it.each([
    ["party", "http://x.test"],
    [7, "javascript:alert(1)"],
    [undefined, "https://a:b@x.test"],
  ])("ignores a stage or link it does not know (%s, %s)", async (stage, stagingUrl) => {
    expect(await runWith({ build: { stage, stagingUrl } })).toMatchObject({ stage: null, stagingUrl: null });
  });

  it("drops files and skipped entries it can't read, and keeps the reply and the rest", async () => {
    const good = { name: "brief.md", size: 1, base64: "eA==" };
    const files = [null, "x", 7, ["a"], { name: "a.md" }, { base64: "eA==" }, { name: 5, base64: "eA==" }, { name: "b.md", base64: null }, good];
    const skipped = [null, "x", {}, { name: 5 }, { name: "video.mp4", reason: "too large" }];
    expect(await runWith({ files, skipped })).toMatchObject({ result: "built", files: [good], skipped: [{ name: "video.mp4", reason: "too large" }] });
  });

  it.each([[undefined], [5], [{ text: "x" }]])("keeps the last good done frame when a later one's result is %j", async (result) => {
    post.mockResolvedValue(streamRes([{ type: "done", result: "first" }, { ...done, build: { stage: "brief" } }, { type: "done", result, build: { stage: "launch" } }]));
    expect(await runWebsiteBuilder(base)).toMatchObject({ result: "built", sessionId: "s1", stage: "brief" });
  });

  it("logs which skills release ran, with the run id", async () => {
    const r = await runWith({ version: "2026.12.1" });
    expect(log.mock.calls).toEqual([["[websites] run r1 used skills release 2026.12.1"]]);
    expect(r).not.toHaveProperty("version");
  });

  it.each([[undefined], [3], [""], ["a\nb"], ["a\rb"], ["a\u2028b"], ["v".repeat(101)]])("does not log the version %j", async (version) => {
    await runWith({ version });
    expect(log).not.toHaveBeenCalled();
  });
});

describe("failures", () => {
  it("says the builder is not available on a 404", async () => {
    post.mockResolvedValue(new Response("{}", { status: 404 }));
    const err = await runWebsiteBuilder(base).catch((e) => e);
    expect(err).toBeInstanceOf(RunRefusedError);
    expect(err.message).toBe("website builder not available");
    expect(WEBSITE_BUILDER_NOT_AVAILABLE).toBe("website builder not available");
  });

  it("is a refusal with the sidecar's text on any other error status", async () => {
    post.mockResolvedValue(new Response("{}", { status: 500 }));
    const err = await runWebsiteBuilder(base).catch((e) => e);
    expect(err).toBeInstanceOf(RunRefusedError);
    expect(err.message.trim()).toBe("Sidecar responded 500");
  });

  it("throws the error frame's message, not a refusal", async () => {
    post.mockResolvedValue(streamRes([done, { type: "error", message: "boom" }]));
    const err = await runWebsiteBuilder(base).catch((e) => e);
    expect(err.message).toBe("boom");
    expect(err).not.toBeInstanceOf(RunRefusedError);
  });

  it("maps a timeout to 'Sidecar call timed out'", async () => {
    post.mockRejectedValue(new DOMException("t", "TimeoutError"));
    await expect(runWebsiteBuilder(base)).rejects.toThrow("Sidecar call timed out");
  });

  it("maps the caller's own abort to 'Sidecar call cancelled'", async () => {
    const ac = new AbortController();
    ac.abort();
    post.mockRejectedValue(new DOMException("aborted", "AbortError"));
    await expect(runWebsiteBuilder({ ...base, signal: ac.signal })).rejects.toThrow("Sidecar call cancelled");
  });
});

describe("stages", () => {
  it("knows the ten stages and complete, each with a label", () => {
    expect(WEBSITE_STAGES).toEqual(["intake", "brief", "direction", "homepage", "motion", "template", "plan", "bulk", "qa", "launch"]);
    expect([...WEBSITE_STAGES, "complete" as const].map((s) => [isWebsiteStage(s), STAGE_LABELS[s]])).toEqual(
      ["Intake", "Brief", "Direction", "Homepage", "Motion", "Template", "Page plan", "All pages", "Quality check", "Launch", "Complete"].map((l) => [true, l]),
    );
    for (const v of ["Intake", "toString", "", null, 1]) expect(isWebsiteStage(v)).toBe(false);
  });

  it("keeps only an https link without a login, at most 300 characters", () => {
    expect(safeStagingUrl("HTTPS://X.test")).toBe("https://x.test/");
    const longest = `https://x.test/${"a".repeat(285)}`;
    expect(safeStagingUrl(longest)).toBe(longest);
    for (const v of [`${longest}a`, "https://a@x.test", "https://:b@x.test", "ftp://x.test", "x.test", "", 5, null]) {
      expect(safeStagingUrl(v)).toBeNull();
    }
  });
});
