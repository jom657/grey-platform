import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import type { IncomingMessage } from "node:http";
import {
  accessArg,
  agentArgs,
  folderIdFor,
  isJsonContentType,
  isLocalHost,
  localPostRefusal,
  readJsonBody,
  parseRequest,
  readSharedSkills,
  readSkillsFrom,
  redactor,
  outFiles,
  sseFrame,
  windowsCommand,
} from "../dev-runner-frames";

const base = {
  runId: "run1",
  agencyId: "ag1",
  chatId: "chat1",
  agentKey: "assistant",
  access: "AGENCY",
  channel: "stable",
  prompt: "hi",
  mcp: { url: "http://localhost:3000/api/agent-mcp", token: "tok-secret-1234567890-abcdefghijklmnop" },
};

describe("dev runner frames", () => {
  it("frames an event as one SSE data line", () => {
    expect(sseFrame({ type: "done" })).toBe('data: {"type":"done"}\n\n');
  });

  it("lists small files, skips bad names and oversize files", async () => {
    const dir = await mkdtemp(join(tmpdir(), "dev-runner-frames-"));
    try {
      await writeFile(join(dir, "plan.md"), "# Plan");
      await writeFile(join(dir, "bad name.md"), "x");
      await writeFile(join(dir, "big.bin"), Buffer.alloc(6 * 1024 * 1024));
      const out = await outFiles(dir);
      expect(out.files).toEqual([{ name: "plan.md", size: 6, base64: Buffer.from("# Plan").toString("base64") }]);
      expect(out.skipped).toEqual([
        { name: "bad name.md", reason: "bad name" },
        { name: "big.bin", reason: "too large" },
      ]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("redacts the token in nested values and keys", () => {
    const out = redactor(["tok-secret-1234567890-abcdefghijklmnop"])({ a: "x tok-secret-1234567890-abcdefghijklmnop y", b: [{ c: "tok-secret-1234567890-abcdefghijklmnop" }], d: { "tok-secret-1234567890-abcdefghijklmnop": 1 } });
    expect(JSON.stringify(out)).not.toContain("tok-secret-1234567890-abcdefghijklmnop");
    expect(JSON.stringify(out)).toContain("[redacted]");
  });

  it("parses a good request and refuses bad ones", () => {
    expect(parseRequest(base)).toMatchObject({ runId: "run1", agentKey: "assistant", access: "AGENCY" });
    expect(parseRequest({ ...base, access: "TEAM", channel: "edge" })).toMatchObject({ access: "TEAM" });
    expect(parseRequest({ ...base, chatId: "../x" })).toBe("invalid chatId");
    expect(parseRequest({ ...base, agencyId: "a/b" })).toBe("invalid agencyId");
    expect(parseRequest({ ...base, resume: { sessionId: "bad id!", prompt: "p" } })).toBe("invalid resume");
    expect(parseRequest({ ...base, model: "gpt" })).toBe("invalid model");
    for (const agentKey of ["sonic", "seo", undefined]) expect(parseRequest({ ...base, agentKey })).toBe("invalid agentKey");
    for (const access of [undefined, "team", "ADMIN"]) expect(parseRequest({ ...base, access })).toBe("invalid access");
    expect(parseRequest({ ...base, channel: "edge" })).toBe("invalid channel");
    expect(parseRequest({ ...base, channel: undefined })).toBe("invalid channel");
    expect(parseRequest({ ...base, agencyId: "ag1-team" })).toBe("invalid agencyId");
    expect(parseRequest({ ...base, mcp: { url: "http://evil.example/x", token: "t".repeat(32) } })).toBe("mcp url not allowed");
    expect(parseRequest({ ...base, mcp: { ...base.mcp, token: "t".repeat(31) } })).toBe("invalid mcp");
    expect(parseRequest({ ...base, mcp: { ...base.mcp, token: "t".repeat(32) } })).not.toBe("invalid mcp");
  });

  it("keeps team runs in their own folder", () => {
    expect(folderIdFor({ agencyId: "ag1", access: "AGENCY" })).toBe("ag1");
    expect(folderIdFor({ agencyId: "ag1", access: "TEAM" })).toBe("ag1-team");
  });

  it("reads the scripts' --access, the agency's level by default", () => {
    expect([accessArg(undefined), accessArg("agency"), accessArg("team"), accessArg("seo")]).toEqual(["AGENCY", "AGENCY", "TEAM", null]);
  });

  it("builds the sidecar's claude args", () => {
    const args = agentArgs({ mcpConfigPath: "c.json", maxTurns: 40, resumeSessionId: "s-1" });
    expect(args).toContain("--strict-mcp-config");
    expect(args[args.indexOf("--disallowedTools") + 1]).toBe("Bash");
    expect(args).toContain("Write(./out/**)");
    expect(args).toEqual(expect.arrayContaining(["--resume", "s-1"]));
  });
  it("reads sharedSkills and skillsFrom from the front matter like the sidecar", () => {
    const md = ["---", "brainSections: [a]", "skillsFrom: [seo, ads]", "sharedSkills: [client-voice-rules, 'x-y']", "---", "# A"].join("\n");
    expect(readSharedSkills(md)).toEqual(["client-voice-rules", "x-y"]);
    expect(readSkillsFrom(md)).toEqual(["seo", "ads"]);
    expect(readSharedSkills("# no front matter")).toEqual([]);
    expect(readSharedSkills(["---", "skills: [a]", "---", ""].join("\n"))).toEqual([]);
  });

  it("allows only loopback Host headers and JSON bodies", () => {
    for (const h of ["127.0.0.1", "127.0.0.1:8790", "localhost:8790", "[::1]:8790"]) expect(isLocalHost(h)).toBe(true);
    for (const h of ["evil.example", "evil.example:8790", "127.0.0.1.evil.example", undefined]) expect(isLocalHost(h)).toBe(false);
    expect(isJsonContentType("application/json; charset=utf-8")).toBe(true);
    expect(isJsonContentType("text/plain")).toBe(false);
    expect(isJsonContentType(undefined)).toBe(false);
  });

  it("quotes every Windows argument into one command string", () => {
    expect(windowsCommand("claude", ["-p", "Read(./**)"])).toBe('claude "-p" "Read(./**)"');
  });
});

describe("the gate both local stand-ins use", () => {
  const req = (o: { remote?: string; host?: string; method?: string; url?: string; type?: string } = {}) =>
    ({
      socket: { remoteAddress: o.remote ?? "127.0.0.1" },
      headers: { host: o.host ?? "127.0.0.1:8791", "content-type": o.type ?? "application/json" },
      method: o.method ?? "POST",
      url: o.url ?? "/platform/x?y=1",
    }) as unknown as IncomingMessage;

  it.each([
    [null, {}],
    [null, { remote: "::ffff:127.0.0.1", host: "localhost:8791" }],
    [403, { remote: "10.0.0.5" }],
    [403, { host: "evil.example.com" }],
    [404, { method: "GET" }],
    [404, { url: "/platform/other" }],
    [415, { type: "text/plain" }],
  ])("answers %p for %p", (code, o) => {
    expect(localPostRefusal(req(o), "/platform/x")).toBe(code);
  });

  const stream = (s: string) => Readable.from([Buffer.from(s)]) as unknown as IncomingMessage;

  it("reads a JSON body and refuses a bad or a huge one", async () => {
    await expect(readJsonBody(stream('{"a":1}'))).resolves.toEqual({ a: 1 });
    await expect(readJsonBody(stream("{"))).rejects.toThrow("invalid json");
    await expect(readJsonBody(stream(`"${"x".repeat(1_000_001)}"`))).rejects.toThrow("too large");
  });
});
