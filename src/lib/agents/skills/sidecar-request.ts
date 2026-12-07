// Every request from the platform to the Claude Code sidecar goes through here.
// - Encrypted: CLAUDE_SIDECAR_URL must be https (plain http only for a sidecar on this machine).
// - Only our apps: the bearer is the platform's own sidecar secret, and each request is signed
//   (HMAC-SHA256 over timestamp, one-time nonce, method, path and body hash), so a copied request
//   can't be replayed or changed. The sidecar checks both (claude-sidecar `src/callers.ts`).
import crypto from "node:crypto";

export type SidecarConfig = { url: string; token: string };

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

/** A signed JSON POST to the sidecar. Throws when it isn't configured or the URL isn't https. */
export async function sidecarPost(path: string, payload: unknown, now: Date = new Date()): Promise<Response> {
  const cfg = sidecarConfig();
  if (!cfg) throw new Error("Claude Code sidecar not configured (set CLAUDE_SIDECAR_URL and CLAUDE_SIDECAR_TOKEN)");
  const body = JSON.stringify(payload);
  const ts = String(Math.floor(now.getTime() / 1000));
  const nonce = crypto.randomBytes(16).toString("hex");
  return fetch(`${cfg.url}${path}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${cfg.token}`,
      "X-Sidecar-Timestamp": ts,
      "X-Sidecar-Nonce": nonce,
      "X-Sidecar-Signature": signSidecarRequest(cfg.token, ts, nonce, "POST", path, body),
    },
    body,
  });
}

/** A readable message for a refused sidecar response (429 rate limit, 401 bad credentials). */
export function sidecarRefusal(res: Response): string {
  if (res.status === 429) {
    const wait = Number(res.headers.get("retry-after"));
    return `The Claude Code sidecar is busy (rate limit)${Number.isFinite(wait) && wait > 0 ? `; try again in ${wait}s` : ""}`;
  }
  if (res.status === 401) return "The Claude Code sidecar refused this app's credentials (check CLAUDE_SIDECAR_TOKEN)";
  return `Sidecar responded ${res.status} ${res.statusText}`;
}
