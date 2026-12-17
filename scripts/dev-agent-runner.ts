/**
 * Dev tool: a local stand-in for the Claude Code sidecar's POST /platform/agent, for end-to-end
 * checks on a machine where the real sidecar (Linux only) can't run. Never used in production:
 * it refuses to start when NODE_ENV=production, binds to 127.0.0.1 only and refuses any
 * non-loopback caller. It does not check the request signature (local only).
 *
 * Usage:
 *   Platform (.env / shell):  CLAUDE_SIDECAR_URL=http://127.0.0.1:8790
 *                             AGENT_MCP_URL=http://localhost:<port>/api/agent-mcp
 *                             AGENTS=on  OUTBOUND_MODE=off
 *   Runner (this script):     DEV_AGENT_SIDECAR_DIR=<claude-sidecar checkout root, holds platform-agents/>
 *                             DEV_AGENT_CLAUDE_TOKEN=<claude setup-token value>
 *                             [DEV_AGENT_RUNNER_PORT=8790] [DEV_AGENT_MAX_TURNS=40]
 *   Then:                     npm run agent:dev-runner
 *
 * The token is read from the environment only, handed to the child as CLAUDE_CODE_OAUTH_TOKEN,
 * and never logged, written to a file or left in a frame (frames and files are checked for it).
 * ANTHROPIC_API_KEY is removed from the child's env.
 */
import { spawn, execFileSync, type ChildProcess } from "node:child_process";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { cp, lstat, mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  MCP_SERVER,
  agentArgs,
  folderIdFor,
  isJsonContentType,
  isLocalHost,
  isSharedSkillName,
  outFiles,
  parseRequest,
  readSharedSkills,
  readSkillsFrom,
  redactor,
  sseFrame,
  windowsCommand,
  type AgentRequest,
} from "../src/lib/agency-agents/dev-runner-frames";

const MAX_BODY = 1_000_000;
const LOOPBACK = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);
const MISSING_SESSION = /^No conversation found with session ID/m;

/** The sidecar's settings.json allow and deny lists (the Linux-only deny paths are dropped). */
function agentSettings(): object {
  return {
    cleanupPeriodDays: 7,
    permissions: { allow: ["Read(./**)", "Edit(./out/**)", "Write(./out/**)"], deny: ["Bash"] },
  };
}

const exists = (p: string) => stat(p).then(() => true, () => false);
const copySkills = (from: string, to: string) =>
  cp(from, to, { recursive: true, filter: async (src) => !(await lstat(src)).isSymbolicLink() });

class SetupError extends Error {}

async function prepareRunFolder(r: AgentRequest, sidecarDir: string) {
  const agentsDir = join(sidecarDir, "platform-agents");
  const agentDir = join(agentsDir, r.agentKey);
  const agentMd = await readFile(join(agentDir, "AGENT.md"), "utf8").catch(() => null);
  if (agentMd === null) throw new SetupError("agent not available");

  // Same check as the sidecar, before anything is created: a missing shared skill must not make the run differ from production.
  const sharedNames = readSharedSkills(agentMd);
  for (const name of sharedNames) {
    const ok = isSharedSkillName(name) && (await exists(join(agentsDir, "shared", name, "SKILL.md")));
    if (!ok) throw new SetupError(`shared skill ${name} is not available`);
  }

  // The agents it borrows skills from, and the text that tells the agent whose run this is.
  const borrowed = readSkillsFrom(agentMd);
  for (const name of borrowed) {
    const ok = isSharedSkillName(name) && (await exists(join(agentsDir, name, "AGENT.md")));
    if (!ok) throw new SetupError(`agent ${name}, whose skills it uses, is not available`);
  }
  const accessText = await readFile(join(agentDir, "access", r.access === "TEAM" ? "team.md" : "agency.md"), "utf8").catch(() => null);
  if (accessText === null) throw new SetupError("agent not available for this access level");

  const folderId = folderIdFor(r);
  const runDir = join(tmpdir(), "agent-runs", folderId, r.chatId);
  const configDir = join(tmpdir(), "agent-runs-config", folderId);
  const outDir = join(runDir, "out");
  const homeDir = join(runDir, "home");
  const mcpConfigPath = join(configDir, `run-${r.runId}.mcp.json`);

  await rm(runDir, { recursive: true, force: true });
  await mkdir(join(runDir, ".claude", "skills"), { recursive: true });
  await mkdir(configDir, { recursive: true });
  await writeFile(join(runDir, "CLAUDE.md"), `${agentMd}\n\n${accessText}`);
  await writeFile(join(runDir, ".claude", "settings.json"), JSON.stringify(agentSettings(), null, 2));
  // Its own skills, then the borrowed agents', then the shared ones. The first skill of a name wins.
  const copySkill = async (from: string, name: string) => {
    const dest = join(runDir, ".claude", "skills", name);
    if (!(await exists(dest))) await copySkills(from, dest);
  };
  for (const agent of [r.agentKey, ...borrowed]) {
    const skillsDir = join(agentsDir, agent, ".claude", "skills");
    for (const name of await readdir(skillsDir).catch(() => [])) await copySkill(join(skillsDir, name), name);
  }
  for (const name of sharedNames) await copySkill(join(agentsDir, "shared", name), name);
  await mkdir(outDir);
  await mkdir(homeDir);
  // The run token goes only into this per-run file, removed when the run ends.
  const mcp = {
    mcpServers: {
      [MCP_SERVER]: { type: "http", url: r.mcp.url, headers: { Authorization: `Bearer ${r.mcp.token}` } },
    },
  };
  await writeFile(mcpConfigPath, JSON.stringify(mcp, null, 2), { flag: "wx", mode: 0o600 });
  return { runDir, outDir, homeDir, configDir, mcpConfigPath };
}

/** On Windows `claude` is a .cmd shim: run it through cmd with every argument double-quoted. */
function startClaude(args: string[], env: NodeJS.ProcessEnv, cwd: string): ChildProcess {
  if (process.platform === "win32") {
    return spawn(windowsCommand("claude", args), { cwd, env, shell: true, stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
  }
  return spawn("claude", args, { cwd, env, stdio: ["pipe", "pipe", "pipe"] });
}

function killTree(child: ChildProcess): void {
  if (child.exitCode !== null || !child.pid) return;
  try {
    if (process.platform === "win32") execFileSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
    else child.kill("SIGTERM");
  } catch {
    /* already gone */
  }
}

class SessionMissing extends Error {}

function runClaude(o: {
  args: string[];
  stdin: string;
  env: NodeJS.ProcessEnv;
  cwd: string;
  timeoutMs: number;
  signal: AbortSignal;
  onFrame: (f: object) => void;
}): Promise<{ result: string; sessionId: string | null }> {
  return new Promise((resolve, reject) => {
    if (o.signal.aborted) return reject(new Error("cancelled"));
    const child = startClaude(o.args, o.env, o.cwd);
    let buf = "";
    let stderr = "";
    let settled = false;
    let sawAssistant = false;
    let result: string | null = null;
    let resultText: string | null = null;
    let isError = false;
    let initSession: string | null = null;
    let resultSession: string | null = null;
    let missing: string | null = null;

    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      o.signal.removeEventListener("abort", onAbort);
      fn();
    };
    const stop = (err: Error) =>
      finish(() => {
        killTree(child);
        reject(err);
      });
    const onAbort = () => stop(new Error("cancelled"));
    const timer = setTimeout(() => stop(new Error(`claude run timed out after ${o.timeoutMs}ms`)), o.timeoutMs);
    o.signal.addEventListener("abort", onAbort, { once: true });

    const handle = (line: string) => {
      if (!line.trim()) return;
      let f: Record<string, unknown>;
      try {
        f = JSON.parse(line) as Record<string, unknown>;
      } catch {
        return;
      }
      o.onFrame(f);
      if (f.type === "assistant") sawAssistant = true;
      if (f.type === "system" && f.subtype === "init" && typeof f.session_id === "string") initSession = f.session_id;
      if (f.type === "result") {
        if (typeof f.result === "string") {
          resultText = f.result;
          if (!f.is_error) result = f.result;
        }
        isError = f.is_error === true;
        if (typeof f.session_id === "string") resultSession = f.session_id;
        if (Array.isArray(f.errors)) {
          for (const e of f.errors) if (typeof e === "string" && MISSING_SESSION.test(e)) missing ??= e;
        }
      }
    };

    child.stdout?.on("data", (d: Buffer) => {
      if (settled) return;
      buf += d.toString();
      const lines = buf.split("\n");
      buf = lines.pop() ?? "";
      lines.forEach(handle);
    });
    child.stderr?.on("data", (d: Buffer) => {
      stderr += d.toString();
    });
    child.on("error", (err) => finish(() => reject(new Error(`failed to spawn claude: ${err.message}`))));
    child.on("close", (code) => {
      if (settled) return;
      handle(buf);
      finish(() => {
        if (!sawAssistant) {
          const m = missing ?? /^No conversation found with session ID.*$/m.exec(stderr)?.[0] ?? null;
          if (m) return reject(new SessionMissing(m.trim()));
        }
        if (isError && resultText) return reject(new Error(resultText));
        if (code !== 0 && code !== null) {
          return reject(new Error(`claude exited with code ${code}: ${(resultText || stderr.trim()).slice(-1500)}`));
        }
        if (result === null) return reject(new Error("claude produced no result frame"));
        resolve({ result, sessionId: resultSession ?? initSession });
      });
    });

    child.stdin?.on("error", () => {});
    child.stdin?.write(o.stdin);
    child.stdin?.end();
  });
}

function readBody(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(new Error("too large"));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch {
        reject(new Error("invalid json"));
      }
    });
    req.on("error", reject);
  });
}

function main(): void {
  if (process.env.NODE_ENV === "production") {
    console.error("[dev-agent-runner] refusing to start: NODE_ENV is production. This is a local dev tool.");
    process.exit(1);
  }
  const sidecarDir = process.env.DEV_AGENT_SIDECAR_DIR?.trim();
  const token = process.env.DEV_AGENT_CLAUDE_TOKEN?.trim();
  if (!sidecarDir || !token) {
    console.error("[dev-agent-runner] set DEV_AGENT_SIDECAR_DIR and DEV_AGENT_CLAUDE_TOKEN (see the usage comment).");
    process.exit(1);
  }
  const port = Number(process.env.DEV_AGENT_RUNNER_PORT) || 8790;
  const maxTurns = Number(process.env.DEV_AGENT_MAX_TURNS) || 40;
  const timeoutMs = Number(process.env.DEV_AGENT_TIMEOUT_MS) || 1_500_000;
  const busy = new Set<string>();

  const handler = async (req: IncomingMessage, res: ServerResponse) => {
    const remote = req.socket.remoteAddress ?? "";
    if (!LOOPBACK.has(remote)) {
      res.writeHead(403).end();
      return;
    }
    if (!isLocalHost(req.headers.host)) {
      res.writeHead(403).end();
      return;
    }
    if (req.method !== "POST" || req.url?.split("?")[0] !== "/platform/agent") {
      res.writeHead(404).end();
      return;
    }
    if (!isJsonContentType(req.headers["content-type"])) {
      res.writeHead(415).end();
      return;
    }
    const fail = (code: number, error: string) => {
      res.writeHead(code, { "Content-Type": "application/json" }).end(JSON.stringify({ error }));
    };
    let parsed: AgentRequest | string;
    try {
      parsed = parseRequest(await readBody(req));
    } catch (e) {
      return fail(400, (e as Error).message);
    }
    if (typeof parsed === "string") return fail(400, parsed);
    const r = parsed;
    const key = `${r.agencyId}:${r.chatId}`;
    if (busy.has(key)) return fail(409, "chat already running");
    busy.add(key);

    let folder: Awaited<ReturnType<typeof prepareRunFolder>> | null = null;
    const abort = new AbortController();
    let ended = false;
    try {
      try {
        folder = await prepareRunFolder(r, sidecarDir);
      } catch (e) {
        if (e instanceof SetupError) {
          console.warn(`[dev-agent-runner] ${e.message}`);
          res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache" });
          res.write(sseFrame({ type: "error", runId: r.runId, message: e.message }));
          return;
        }
        return fail(400, "agent setup failed");
      }
      res.on("close", () => {
        if (!ended) abort.abort();
      });
      res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" });
      const redact = redactor([token, r.mcp.token]);
      const send = (frame: object) => {
        if (ended || abort.signal.aborted) return;
        try {
          res.write(sseFrame(redact(frame)));
        } catch {
          /* client gone */
        }
      };
      send({ type: "started", runId: r.runId, agentKey: r.agentKey });
      const ping = setInterval(() => send({ type: "ping" }), 30_000);

      // Inherit the environment (claude.cmd needs PATH), minus the API key; own HOME and config dir.
      const env: NodeJS.ProcessEnv = { ...process.env };
      delete env.ANTHROPIC_API_KEY;
      Object.assign(env, {
        HOME: folder.homeDir,
        CLAUDE_CONFIG_DIR: folder.configDir,
        DISABLE_AUTOUPDATER: "1",
        CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
        CLAUDE_CODE_OAUTH_TOKEN: token,
      });
      const f = folder;
      const once = (prompt: string, resumeSessionId?: string) =>
        runClaude({
          args: agentArgs({ mcpConfigPath: f.mcpConfigPath, maxTurns, model: r.model, resumeSessionId }),
          stdin: prompt,
          env,
          cwd: f.runDir,
          timeoutMs,
          signal: abort.signal,
          onFrame: send,
        });
      try {
        let out: { result: string; sessionId: string | null };
        if (r.resume) {
          try {
            out = await once(r.resume.prompt, r.resume.sessionId);
          } catch (e) {
            if (!(e instanceof SessionMissing)) throw e;
            out = await once(r.prompt);
          }
        } else {
          out = await once(r.prompt);
        }
        const { files, skipped } = await outFiles(f.outDir);
        const safe = files.filter((x) => {
          const body = Buffer.from(x.base64, "base64");
          const hit = [token, r.mcp.token].some((s) => s.length >= 8 && body.includes(Buffer.from(s)));
          if (hit) skipped.push({ name: x.name, reason: "contains a secret" });
          return !hit;
        });
        send({ type: "done", runId: r.runId, result: out.result, sessionId: out.sessionId, files: safe, skipped });
      } catch (e) {
        send({ type: "error", runId: r.runId, message: e instanceof Error ? e.message : String(e) });
      } finally {
        clearInterval(ping);
      }
    } finally {
      ended = true;
      if (folder) {
        await rm(folder.runDir, { recursive: true, force: true }).catch(() => {});
        await rm(folder.mcpConfigPath, { force: true }).catch(() => {});
      }
      busy.delete(key);
      try {
        res.end();
      } catch {
        /* client gone */
      }
    }
  };

  const server = createServer((req, res) => {
    handler(req, res).catch(() => {
      try {
        if (!res.headersSent) res.writeHead(500);
        res.end();
      } catch {
        /* ignore */
      }
    });
  });
  server.listen(port, "127.0.0.1", () => {
    console.log(`[dev-agent-runner] listening on http://127.0.0.1:${port} (POST /platform/agent). Local use only.`);
  });
}

main();
