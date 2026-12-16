// Safe mode for every outbound write (spec §6.2, infra spec §6.1).
// OUTBOUND_MODE = off | test | live. Unset or anything else = off.
//   off  → every guarded send throws; schedulers and workers don't start.
//   test → only targets in OUTBOUND_TEST_ALLOWLIST (comma-separated, case-insensitive).
//   live → everything allowed. Only switch-over sets this.
// The guard sits at the send layer (first line of each send function), so it
// also holds when Redis is down and workers run inline.

export type OutboundMode = "off" | "test" | "live";

export type OutboundChannel =
  | "email"
  | "whatsapp"
  | "gbp"
  | "lsa"
  | "ads"
  | "social"
  | "wordpress"
  | "crm"
  | "callrail"
  | "discord"
  | "youtube"
  | "drive"
  | "vault"
  | "billing"
  | "magnet";

export class OutboundBlockedError extends Error {
  readonly channel: OutboundChannel;
  readonly target: string;
  constructor(channel: OutboundChannel, target: string, mode: OutboundMode) {
    super(`Outbound ${channel} blocked (OUTBOUND_MODE=${mode}): ${target || "(no target)"}`);
    this.name = "OutboundBlockedError";
    this.channel = channel;
    this.target = target;
  }
}

export function getOutboundMode(): OutboundMode {
  const raw = process.env.OUTBOUND_MODE;
  return raw === "live" || raw === "test" ? raw : "off";
}

function allowlist(): Set<string> {
  return new Set(
    (process.env.OUTBOUND_TEST_ALLOWLIST ?? "")
      .split(",")
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean),
  );
}

// "agent-deliverable": an agency agent's deliverable saved to Drive. "agent-upload": a file the team's
// agents upload to a client's Drive through the team MCP (one-time upload links, client notes).
export type OutboundOpts = { reason?: "agent-deliverable" | "agent-upload" };

/** AGENTS=on: outside live, the agency-agent worker runs (and nothing else starts). */
export function agentsCarveOut(): boolean {
  return process.env.AGENTS === "on";
}

/** True when the agency-agent worker should be running: live, or the AGENTS=on carve-out. */
export function agentWorkerExpected(): boolean {
  return getOutboundMode() === "live" || agentsCarveOut();
}

export function assertOutboundAllowed(channel: OutboundChannel, target: string, opts?: OutboundOpts): void {
  const mode = getOutboundMode();
  if (mode === "live") return;
  // The agent exception: a deliverable or team upload saved to Drive, with AGENTS=on. Every other channel stays refused.
  if (channel === "drive" && (opts?.reason === "agent-deliverable" || opts?.reason === "agent-upload") && agentsCarveOut()) return;
  const t = (target ?? "").trim().toLowerCase();
  if (mode === "test" && t && allowlist().has(t)) return;
  throw new OutboundBlockedError(channel, target, mode);
}

/**
 * Soft version for fire-and-forget helpers (Drive archiving, sheet mirrors):
 * returns false and logs instead of throwing, so the caller carries on as if
 * the service weren't configured.
 */
export function outboundAllowed(channel: OutboundChannel, target: string, opts?: OutboundOpts): boolean {
  try {
    assertOutboundAllowed(channel, target, opts);
    return true;
  } catch (err) {
    console.warn(`[outbound] ${(err as Error).message}`);
    return false;
  }
}

/**
 * Schedulers and workers act on every client in the database, so they only
 * run in live. Test mode is for manual sends to the allowlist.
 */
export function shouldStartBackgroundJobs(): boolean {
  return getOutboundMode() === "live";
}

/**
 * Pre-launch fetch mode (analytics store design §6, operations design §11):
 * outside live, ANALYTICS_FETCH=on starts only the analytics-fetch worker and
 * its planner. Fetching only reads from the source APIs; nothing is sent, and
 * every guarded send still refuses.
 */
export function analyticsFetchOnly(): boolean {
  return getOutboundMode() !== "live" && process.env.ANALYTICS_FETCH?.trim().toLowerCase() === "on";
}

/**
 * ANALYTICS_FETCH=backfill (outside live): only the backfill of newly linked
 * sources (60 days of history), no nightly fetch. Reads only, like "on".
 */
export function analyticsBackfillOnly(): boolean {
  return getOutboundMode() !== "live" && process.env.ANALYTICS_FETCH?.trim().toLowerCase() === "backfill";
}
