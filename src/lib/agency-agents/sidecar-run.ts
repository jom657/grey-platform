// The platform's client for the sidecar's POST /platform/agent (Plan 3). One agent run:
// send the prompt and a run token, relay the SSE frames, return what the `done` frame carries.
// Take the result and session id ONLY from `done`: a resume that falls back to a fresh session
// forwards the failed attempt's own system/init and an error `result` frame first.
import type { AgentAccess } from "@prisma/client";
import { sidecarPost, sidecarRefusal } from "@/lib/agents/skills/sidecar-request";
import { readSidecarStream, withSidecarAbortErrors } from "@/lib/agents/skills/sidecar-stream";
import { isAgentFileName } from "@/lib/agency-agents/file-name";

export type AgentChannel = "edge" | "stable";

/** Our team's chats run on the edge channel, agencies' (the house agency's too) on stable: the sidecar refuses AGENCY on edge. */
export function agentChannelFor(access: AgentAccess): AgentChannel {
  return access === "TEAM" ? "edge" : "stable";
}

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

/** The platform's public /api/agent-mcp URL the sidecar's agent calls, or null when unset or unsafe. */
export function agentMcpUrl(env: Record<string, string | undefined> = process.env): string | null {
  const raw = env.AGENT_MCP_URL?.trim();
  if (!raw) return null;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" && !(u.protocol === "http:" && LOCAL_HOSTS.has(u.hostname))) return null;
  return raw;
}

/** A file the sidecar keeps for 7 days instead of sending inline (contract C2). */
export type LargeRunFile = { name: string; size: number; sha256: string };

export type AgentRunResult = {
  result: string;
  sessionId: string | null;
  files: { name: string; size: number; base64: string }[];
  skipped: { name: string; reason: string }[];
  largeFiles: LargeRunFile[];
};

const MAX_LARGE_FILE_BYTES = 524_288_000;
const MAX_LARGE_FILES = 100;
const SHA256_HEX = /^[a-f0-9]{64}$/;

/** The done frame's `largeFiles`, keeping only well-formed entries (name rule, 1 byte to 500 MB, hex sha256), at most 100. */
export function parseLargeFiles(v: unknown): LargeRunFile[] {
  if (!Array.isArray(v)) return [];
  const out: LargeRunFile[] = [];
  for (const e of v) {
    if (out.length >= MAX_LARGE_FILES) break;
    if (!e || typeof e !== "object") continue;
    const { name, size, sha256 } = e as Record<string, unknown>;
    if (typeof name !== "string" || !isAgentFileName(name)) continue;
    if (typeof size !== "number" || !Number.isInteger(size) || size < 1 || size > MAX_LARGE_FILE_BYTES) continue;
    if (typeof sha256 !== "string" || !SHA256_HEX.test(sha256)) continue;
    out.push({ name, size, sha256 });
  }
  return out;
}

/** 25 minutes: queue + run, under the run token's 30. */
export const AGENT_SIDECAR_TIMEOUT_MS = 1_500_000;

export async function runAgencyAgent(o: {
  runId: string;
  agencyId: string;
  chatId: string;
  agentKey: "assistant";
  access: AgentAccess;
  channel: AgentChannel;
  prompt: string;
  resume?: { sessionId: string; prompt: string };
  model?: "haiku" | "sonnet" | "opus";
  runToken: string;
  onFrame?: (frame: object) => void;
  signal?: AbortSignal;
  timeoutMs?: number;
}): Promise<AgentRunResult> {
  return withSidecarAbortErrors(o.signal, () => runInner(o));
}

/** The sidecar answered with an HTTP error instead of a stream: the run never started. */
export class RunRefusedError extends Error {}

/** The sidecar's 400 when no skills version on this run's channel holds the agent (its src/agent/turn.ts). */
export const AGENT_NOT_AVAILABLE = "agent not available";

async function refusal(res: Response): Promise<RunRefusedError> {
  if (res.status === 400) {
    const body = (await res.json().catch(() => null)) as { error?: unknown } | null;
    // Any other 400 is a bug in our request and keeps the generic text.
    if (body?.error === AGENT_NOT_AVAILABLE) return new RunRefusedError(AGENT_NOT_AVAILABLE);
  }
  return new RunRefusedError(sidecarRefusal(res));
}

async function runInner(o: Parameters<typeof runAgencyAgent>[0]): Promise<AgentRunResult> {
  const url = agentMcpUrl();
  if (!url) throw new Error("Agent MCP URL not configured");
  const res = await sidecarPost(
    "/agent",
    {
      runId: o.runId,
      agencyId: o.agencyId,
      chatId: o.chatId,
      agentKey: o.agentKey,
      access: o.access,
      channel: o.channel,
      prompt: o.prompt,
      ...(o.resume ? { resume: o.resume } : {}),
      ...(o.model ? { model: o.model } : {}),
      mcp: { url, token: o.runToken },
    },
    new Date(),
    { timeoutMs: o.timeoutMs ?? AGENT_SIDECAR_TIMEOUT_MS, ...(o.signal ? { signal: o.signal } : {}) },
  );
  if (!res.ok) throw await refusal(res);
  const done = await readSidecarStream(res, o.onFrame);
  return {
    result: done.result as string,
    sessionId: typeof done.sessionId === "string" ? done.sessionId : null,
    files: Array.isArray(done.files) ? (done.files as AgentRunResult["files"]) : [],
    skipped: Array.isArray(done.skipped) ? (done.skipped as AgentRunResult["skipped"]) : [],
    largeFiles: parseLargeFiles(done.largeFiles),
  };
}
