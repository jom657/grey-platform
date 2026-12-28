// The platform's client for the sidecar's POST /platform/agent (Plan 3). One agent run:
// send the prompt and a run token, relay the SSE frames, return what the `done` frame carries.
// Take the result and session id ONLY from `done`: a resume that falls back to a fresh session
// forwards the failed attempt's own system/init and an error `result` frame first.
import type { AgentAccess } from "@prisma/client";
import { sidecarPost, sidecarRefusal } from "@/lib/agents/skills/sidecar-request";
import { parseSseFrames } from "@/lib/agents/skills/sidecar";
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
  try {
    return await runInner(o);
  } catch (err) {
    const name = (err as { name?: string } | null)?.name;
    if (name === "TimeoutError") throw new Error("Sidecar call timed out");
    if (name === "AbortError") {
      // The caller's own signal: a cancel (e.g. worker shutdown), not a timeout. Otherwise the
      // abort can only have come from the timeout signal.
      throw new Error(o.signal?.aborted ? "Sidecar call cancelled" : "Sidecar call timed out");
    }
    throw err;
  }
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
  if (!res.body) throw new Error(sidecarRefusal(res));

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let done: AgentRunResult | null = null;
  let errorMessage: string | null = null;

  for (;;) {
    const { done: eof, value } = await reader.read();
    if (eof) break;
    buffer += decoder.decode(value, { stream: true });
    const parsed = parseSseFrames(buffer);
    buffer = parsed.rest;
    for (const frame of parsed.frames) {
      o.onFrame?.(frame);
      const rec = frame as {
        type?: string;
        result?: unknown;
        sessionId?: unknown;
        files?: unknown;
        skipped?: unknown;
        largeFiles?: unknown;
        message?: unknown;
      };
      if (rec.type === "done" && typeof rec.result === "string") {
        done = {
          result: rec.result,
          sessionId: typeof rec.sessionId === "string" ? rec.sessionId : null,
          files: Array.isArray(rec.files) ? (rec.files as AgentRunResult["files"]) : [],
          skipped: Array.isArray(rec.skipped) ? (rec.skipped as AgentRunResult["skipped"]) : [],
          largeFiles: parseLargeFiles(rec.largeFiles),
        };
      } else if (rec.type === "error") {
        errorMessage = typeof rec.message === "string" ? rec.message : "sidecar error";
      }
    }
  }
  if (errorMessage) throw new Error(errorMessage);
  if (!done) throw new Error("Sidecar stream ended without a result");
  return done;
}
