// Pure helpers for scripts/dev-agent-runner.ts (the local agent runner). Kept under src/ so
// tsc and jest cover them. Same limits as the sidecar's collectOutFiles.
import { readdir, open } from "node:fs/promises";
import type { IncomingMessage } from "node:http";
import { join } from "node:path";
import type { AgentAccess } from "@prisma/client";
import { isAgentFileName } from "./file-name";

const MAX_FILE = 5 * 1024 * 1024;
const MAX_TOTAL = 10 * 1024 * 1024;
const MAX_FILES = 20;

export type OutFile = { name: string; size: number; base64: string };

export function sseFrame(o: object): string {
  return `data: ${JSON.stringify(o)}\n\n`;
}

/** Reads the run's out/ files for the `done` frame. Bad names and over-limit files are skipped with a reason. */
export async function outFiles(
  dir: string,
): Promise<{ files: OutFile[]; skipped: { name: string; reason: string }[] }> {
  const files: OutFile[] = [];
  const skipped: { name: string; reason: string }[] = [];
  let total = 0;
  for (const name of (await readdir(dir)).sort()) {
    const skip = (reason: string) => skipped.push({ name, reason });
    if (!isAgentFileName(name)) {
      skip("bad name");
      continue;
    }
    const handle = await open(join(dir, name), "r");
    try {
      const st = await handle.stat();
      if (!st.isFile()) {
        skip("not a file");
        continue;
      }
      if (st.size > MAX_FILE) {
        skip("too large");
        continue;
      }
      if (files.length >= MAX_FILES) {
        skip("too many files");
        continue;
      }
      if (total + st.size > MAX_TOTAL) {
        skip("total too large");
        continue;
      }
      const body = await handle.readFile();
      total += body.length;
      files.push({ name, size: body.length, base64: body.toString("base64") });
    } finally {
      await handle.close();
    }
  }
  return { files, skipped };
}

export const MCP_SERVER = "agency-agents";
const ID = /^[A-Za-z0-9_-]{1,64}$/;
const SESSION_ID = /^[A-Za-z0-9-]{1,64}$/;
// Mirrors the sidecar: run tokens under 32 characters are refused.
const MIN_TOKEN = 32;
const TEAM_SUFFIX = "-team";
const MODELS = ["haiku", "sonnet", "opus"];
const MAX_PROMPT = 200_000;
const SHARED_NAME = /^[a-z0-9-]+$/;

/** One `key: [a, b]` list of the sidecar's front matter (src/agent/front-matter.ts): inline list only, [] when absent. */
function readList(agentMd: string, key: "sharedSkills" | "skillsFrom"): string[] {
  const lines = agentMd.replace(/^\uFEFF/, "").split(/\r\n|\r|\n/);
  if (lines[0]?.trimEnd() !== "---") return [];
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i].trimEnd();
    if (line === "---") return [];
    const m = /^(\w+):[ \t]*\[(.*)\]$/.exec(line);
    if (m?.[1] === key) {
      return m[2]
        .split(",")
        .map((s) => s.trim().replace(/^(["'])(.*)\1$/, "$2"))
        .filter((s) => s !== "");
    }
  }
  return [];
}

export const readSharedSkills = (agentMd: string): string[] => readList(agentMd, "sharedSkills");

/** The agents whose skills this one borrows. */
export const readSkillsFrom = (agentMd: string): string[] => readList(agentMd, "skillsFrom");

/** True for a shared skill or borrowed agent name the sidecar accepts. */
export const isSharedSkillName = (name: string): boolean => SHARED_NAME.test(name);

const HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);

/** Host header allowlist (loopback names, with or without a port): blocks DNS-rebinding posts. */
export function isLocalHost(host: string | undefined): boolean {
  if (!host) return false;
  const m = /^(\[::1\]|[^:]+)(?::\d{1,5})?$/.exec(host.trim().toLowerCase());
  return !!m && HOSTS.has(m[1]);
}

export function isJsonContentType(ct: string | undefined): boolean {
  return /^application\/json\s*(;|$)/i.test(ct ?? "");
}

const LOOPBACK = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);
const MAX_BODY = 1_000_000;

/** The gate of a local stand-in (this runner and scripts/dev-website-builder.ts): the status to refuse a
 *  request with, or null for a JSON POST to `path` from this machine. */
export function localPostRefusal(req: IncomingMessage, path: string): 403 | 404 | 415 | null {
  if (!LOOPBACK.has(req.socket.remoteAddress ?? "") || !isLocalHost(req.headers.host)) return 403;
  if (req.method !== "POST" || req.url?.split("?")[0] !== path) return 404;
  return isJsonContentType(req.headers["content-type"]) ? null : 415;
}

export function readJsonBody(req: IncomingMessage): Promise<unknown> {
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

/** On Windows the claude .cmd shim needs a shell: one command string, every argument double-quoted. */
export function windowsCommand(cmd: string, args: string[]): string {
  return [cmd, ...args.map((a) => `"${a.replace(/"/g, "")}"`)].join(" ");
}

export type AgentRequest = {
  runId: string;
  agencyId: string;
  chatId: string;
  agentKey: "assistant";
  access: AgentAccess;
  prompt: string;
  resume?: { sessionId: string; prompt: string };
  model?: string;
  mcp: { url: string; token: string };
};

/** The folder name of a run's files and sessions, like the sidecar's: our team's are kept apart from the agency's. */
export const folderIdFor = (r: Pick<AgentRequest, "agencyId" | "access">): string =>
  r.access === "TEAM" ? `${r.agencyId}${TEAM_SUFFIX}` : r.agencyId;

/** The dev scripts' `--access agency|team`, the agency's level by default. Null for anything else. */
export function accessArg(value: string | undefined): AgentAccess | null {
  if (value === undefined || value === "agency") return "AGENCY";
  return value === "team" ? "TEAM" : null;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const text = (v: unknown): v is string => typeof v === "string" && v.length >= 1 && v.length <= MAX_PROMPT;

export function parseRequest(body: unknown): AgentRequest | string {
  if (!isObj(body)) return "invalid body";
  for (const f of ["runId", "agencyId", "chatId"]) {
    if (typeof body[f] !== "string" || !ID.test(body[f] as string)) return `invalid ${f}`;
  }
  if ((body.agencyId as string).toLowerCase().endsWith(TEAM_SUFFIX)) return "invalid agencyId";
  if (body.agentKey !== "assistant") return "invalid agentKey";
  const { access, channel } = body;
  if (access !== "AGENCY" && access !== "TEAM") return "invalid access";
  if (channel !== "stable" && !(channel === "edge" && access === "TEAM")) return "invalid channel";
  if (!text(body.prompt)) return "invalid prompt";
  let resume: AgentRequest["resume"];
  if (body.resume !== undefined) {
    const r = body.resume;
    if (!isObj(r) || typeof r.sessionId !== "string" || !SESSION_ID.test(r.sessionId) || !text(r.prompt)) {
      return "invalid resume";
    }
    resume = { sessionId: r.sessionId, prompt: r.prompt };
  }
  if (body.model !== undefined && (typeof body.model !== "string" || !MODELS.includes(body.model))) return "invalid model";
  const mcp = body.mcp;
  if (!isObj(mcp) || typeof mcp.token !== "string" || mcp.token.length < MIN_TOKEN || typeof mcp.url !== "string") return "invalid mcp";
  try {
    const u = new URL(mcp.url);
    const local = u.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname);
    if (u.protocol !== "https:" && !local) return "mcp url not allowed";
  } catch {
    return "mcp url not allowed";
  }
  return {
    runId: body.runId as string,
    agencyId: body.agencyId as string,
    chatId: body.chatId as string,
    agentKey: body.agentKey,
    access,
    prompt: body.prompt,
    ...(resume ? { resume } : {}),
    ...(typeof body.model === "string" ? { model: body.model } : {}),
    mcp: { url: mcp.url, token: mcp.token },
  };
}

/** The sidecar's agentArgs (src/agent/sandbox.ts). The prompt goes to stdin, not argv. */
export function agentArgs(o: { mcpConfigPath: string; maxTurns: number; model?: string; resumeSessionId?: string }): string[] {
  return [
    "-p",
    "--output-format",
    "stream-json",
    "--verbose",
    "--mcp-config",
    o.mcpConfigPath,
    "--strict-mcp-config",
    "--max-turns",
    String(o.maxTurns),
    "--permission-mode",
    "dontAsk",
    "--disallowedTools",
    "Bash",
    "--allowedTools",
    "Read(./**)",
    "Glob",
    "Grep",
    "Edit(./out/**)",
    "Write(./out/**)",
    "WebFetch",
    "WebSearch",
    "Skill",
    `mcp__${MCP_SERVER}`,
    ...(o.resumeSessionId ? ["--resume", o.resumeSessionId] : []),
    ...(o.model ? ["--model", o.model] : []),
  ];
}


export function redactor(secrets: string[]): (frame: object) => object {
  const list = secrets.filter((s) => s.length >= 8).sort((a, b) => b.length - a.length);
  if (!list.length) return (f) => f;
  const str = (s: string) => list.reduce((acc, x) => acc.split(x).join("[redacted]"), s);
  const walk = (v: unknown): unknown => {
    if (typeof v === "string") return str(v);
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === "object") {
      return Object.fromEntries(Object.entries(v).map(([k, val]) => [str(k), walk(val)]));
    }
    return v;
  };
  return (f) => walk(JSON.parse(JSON.stringify(f))) as object;
}

