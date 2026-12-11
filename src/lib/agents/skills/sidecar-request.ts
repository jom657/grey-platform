// Every request from the platform to the Claude Code sidecar goes through here.
// - Encrypted: CLAUDE_SIDECAR_URL must be https (plain http only for a sidecar on this machine).
// - Only our apps: the bearer is the platform's own sidecar secret, and each request is signed
//   (HMAC-SHA256 over timestamp, one-time nonce, method, path and body hash), so a copied request
//   can't be replayed or changed. The sidecar checks both (claude-sidecar `src/callers.ts`).
// - Its own endpoint: one sidecar serves MagnetOS and the platform, but the platform's calls all go
//   under /platform (POST /platform/run, ...) and the sidecar refuses this app's key anywhere else.
import crypto from "node:crypto";

export type SidecarConfig = { url: string; token: string };

/** The platform's endpoint prefix on the shared sidecar (MagnetOS uses /magnetos). */
export const SIDECAR_CALLER_PREFIX = "/platform";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

/** The sidecar's base URL and secret, or null when not set. Throws on a non-https remote URL. */
export function sidecarConfig(env: Record<string, string | undefined> = process.env): SidecarConfig | null {
  const raw = env.CLAUDE_SIDECAR_URL?.trim();
  const token = env.CLAUDE_SIDECAR_TOKEN?.trim();
  if (!raw || !token) return null;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new Error("CLAUDE_SIDECAR_URL is not a valid URL");
  }
  if (u.protocol !== "https:" && !(u.protocol === "http:" && LOCAL_HOSTS.has(u.hostname))) {
    throw new Error("CLAUDE_SIDECAR_URL must use https");
  }
  return { url: raw.replace(/\/$/, ""), token };
}

/** True when the sidecar is set up with an https (or local) URL and a secret. */
export function sidecarConfigured(env: Record<string, string | undefined> = process.env): boolean {
  try {
    return sidecarConfig(env) !== null;
  } catch {
    return false;
  }
}

export function signSidecarRequest(secret: string, ts: string, nonce: string, method: string, path: string, body: string): string {
  const bodyHash = crypto.createHash("sha256").update(body).digest("hex");
  return crypto.createHmac("sha256", secret).update(`${ts}\n${nonce}\n${method.toUpperCase()}\n${path}\n${bodyHash}`).digest("hex");
}

type CallOpts = { timeoutMs?: number; signal?: AbortSignal };

/** The caller's signal and/or a timeout, combined; none unless asked, so long automation runs stay unbounded. */
function callSignal(opts?: CallOpts): AbortSignal | undefined {
  const signals: AbortSignal[] = [];
  if (opts?.signal) signals.push(opts.signal);
  if (opts?.timeoutMs !== undefined) signals.push(AbortSignal.timeout(opts.timeoutMs));
  return signals.length ? AbortSignal.any(signals) : undefined;
}

/** The bearer and the signature headers for one request (`url.pathname` and the exact body are signed). */
function authHeaders(cfg: SidecarConfig, method: "GET" | "POST", url: URL, body: string, now: Date): Record<string, string> {
  const ts = String(Math.floor(now.getTime() / 1000));
  const nonce = crypto.randomBytes(16).toString("hex");
  return {
    Authorization: `Bearer ${cfg.token}`,
    "X-Sidecar-Timestamp": ts,
    "X-Sidecar-Nonce": nonce,
    "X-Sidecar-Signature": signSidecarRequest(cfg.token, ts, nonce, method, url.pathname, body),
  };
}

function requireConfig(): SidecarConfig {
  const cfg = sidecarConfig();
  if (!cfg) throw new Error("Claude Code sidecar not configured (set CLAUDE_SIDECAR_URL and CLAUDE_SIDECAR_TOKEN)");
  return cfg;
}

/** A signed JSON POST to the platform's endpoint on the sidecar (`path` like "/run" → /platform/run).
 *  Throws when it isn't configured or the URL isn't https. */
export async function sidecarPost(
  path: string,
  payload: unknown,
  now: Date = new Date(),
  opts?: CallOpts,
): Promise<Response> {
  const cfg = requireConfig();
  const body = JSON.stringify(payload);
  const url = new URL(`${cfg.url}${SIDECAR_CALLER_PREFIX}${path}`);
  const signal = callSignal(opts);
  return fetch(url.toString(), {
    method: "POST",
    ...(signal ? { signal } : {}),
    headers: { "Content-Type": "application/json", ...authHeaders(cfg, "POST", url, body, now) },
    body,
  });
}

/** A signed GET on the platform's endpoint on the sidecar (`path` like "/agent-files/<runId>/<name>"),
 *  signed over "GET" and an empty body. The caller reads (or cancels) the response body. */
export async function sidecarGet(path: string, opts?: CallOpts): Promise<Response> {
  const cfg = requireConfig();
  const url = new URL(`${cfg.url}${SIDECAR_CALLER_PREFIX}${path}`);
  const signal = callSignal(opts);
  return fetch(url.toString(), {
    method: "GET",
    ...(signal ? { signal } : {}),
    headers: authHeaders(cfg, "GET", url, "", new Date()),
  });
}

/** A readable message for a refused sidecar response (429 rate limit, 401 bad credentials). */
export function sidecarRefusal(res: Response): string {
  if (res.status === 429) {
    const wait = Number(res.headers.get("retry-after"));
    return `The Claude Code sidecar is busy (rate limit)${Number.isFinite(wait) && wait > 0 ? `; try again in ${wait}s` : ""}`;
  }
  if (res.status === 401) return "The Claude Code sidecar refused this app's credentials (check CLAUDE_SIDECAR_TOKEN)";
  if (res.status === 403) return "The Claude Code sidecar refused this endpoint for this app's key (check CLAUDE_SIDECAR_TOKEN is the platform secret)";
  if (res.status === 409) return "This chat is already running";
  if (res.status === 503) return "The agent runner isn't configured";
  return `Sidecar responded ${res.status} ${res.statusText}`;
}
