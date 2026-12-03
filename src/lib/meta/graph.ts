// Small Graph API client for posting to a client's Facebook Page and Instagram
// account. Every call carries appsecret_proof and a timeout; failures throw a
// MetaError with friendly text (errors.ts).
import { createHmac } from "crypto";
import { metaErrorFrom } from "@/lib/meta/errors";
import { assertOutboundAllowed } from "@/lib/platform/outbound";

const DEFAULT_VERSION = "v24.0";
const DEFAULT_TIMEOUT_MS = 15_000;

export function isMetaConfigured(): boolean {
  return !!(process.env.PLATFORM_META_APP_ID && process.env.PLATFORM_META_APP_SECRET);
}

export function graphVersion(): string {
  return process.env.META_GRAPH_VERSION || DEFAULT_VERSION;
}

export function appSecretProof(token: string): string {
  return createHmac("sha256", process.env.PLATFORM_META_APP_SECRET ?? "").update(token).digest("hex");
}

export async function graphFetch<T>(
  path: string,
  opts: { token: string; method?: "GET" | "POST" | "DELETE"; params?: Record<string, string>; timeoutMs?: number }
): Promise<T> {
  const method = opts.method ?? "GET";
  if (method !== "GET") assertOutboundAllowed("social", path);
  const params = new URLSearchParams({ ...opts.params, access_token: opts.token, appsecret_proof: appSecretProof(opts.token) });
  const base = `https://graph.facebook.com/${graphVersion()}${path}`;
  const signal = AbortSignal.timeout(opts.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  const res =
    method === "POST"
      ? await fetch(base, {
          method,
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: params.toString(),
          signal,
        })
      : await fetch(`${base}?${params}`, { method, signal });
  const body = (await res.json().catch(() => ({}))) as T & { error?: unknown };
  if (!res.ok || (body && typeof body === "object" && "error" in body && body.error)) throw metaErrorFrom(res.status, body);
  return body;
}
