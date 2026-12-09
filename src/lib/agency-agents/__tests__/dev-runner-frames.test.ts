import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  agentArgs,
  isJsonContentType,
  isLocalHost,
  parseRequest,
  readSharedSkills,
  redactor,
  outFiles,
  sseFrame,
  windowsCommand,
} from "../dev-runner-frames";

const base = {
  runId: "run1",
  agencyId: "ag1",
  chatId: "chat1",
  agentKey: "seo",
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
    expect(parseRequest(base)).toMatchObject({ runId: "run1", agentKey: "seo" });
    expect(parseRequest({ ...base, chatId: "../x" })).toBe("invalid chatId");
    expect(parseRequest({ ...base, agencyId: "a/b" })).toBe("invalid agencyId");
    expect(parseRequest({ ...base, resume: { sessionId: "bad id!", prompt: "p" } })).toBe("invalid resume");
    expect(parseRequest({ ...base, model: "gpt" })).toBe("invalid model");
    expect(parseRequest({ ...base, agentKey: "sonic" })).toBe("invalid agentKey");
    expect(parseRequest({ ...base, mcp: { url: "http://evil.example/x", token: "t".repeat(32) } })).toBe("mcp url not allowed");
    expect(parseRequest({ ...base, mcp: { ...base.mcp, token: "t".repeat(31) } })).toBe("invalid mcp");
    expect(parseRequest({ ...base, mcp: { ...base.mcp, token: "t".repeat(32) } })).not.toBe("invalid mcp");
  });

  it("builds the sidecar's claude args", () => {
    const args = agentArgs({ mcpConfigPath: "c.json", maxTurns: 40, resumeSessionId: "s-1" });
    expect(args).toContain("--strict-mcp-config");
    expect(args[args.indexOf("--disallowedTools") + 1]).toBe("Bash");
    expect(args).toContain("Write(./out/**)");
    expect(args).toEqual(expect.arrayContaining(["--resume", "s-1"]));
  });
  it("reads sharedSkills from the front matter like the sidecar", () => {
    const md = ["---", "brainSections: [a]", "sharedSkills: [client-voice-rules, 'x-y']", "---", "# A"].join("\n");
    expect(readSharedSkills(md)).toEqual(["client-voice-rules", "x-y"]);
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
