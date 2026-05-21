// Authenticated HighLevel API client.
//
// Every server-side caller goes through `crmFetch(locationId, path, init)`.
// The wrapper:
//   1. Loads the stored token row by locationId
//   2. Refreshes the access_token if it expires within 60s
//   3. Decrypts the token and attaches the Authorization header
//   4. Calls `fetch` with sensible defaults (`Version: 2021-07-28`, JSON)
//   5. Persists `lastSyncAt` on a successful 2xx response
//
// Errors propagate — callers decide whether to surface or swallow them.
// We intentionally do NOT auto-retry network failures here; that policy
// belongs to whatever code calls us (BullMQ jobs vs. interactive UI).

import { decryptKey, encryptKey } from "@/lib/agents/security/crypto";
import prisma from "@/lib/prisma";
import { refreshAccessToken } from "./oauth";

const API_BASE = "https://services.leadconnectorhq.com";
const REFRESH_LEAD_MS = 60_000; // refresh if expiring within 60s

// Re-export so the API_BASE constant has one home.
export { API_BASE };

/**
 * Loads a GhlLocation row by locationId, refreshes the token if it's
 * about to expire, and returns a plaintext access token ready to use as
 * a Bearer credential.
 *
 * Throws when the location row doesn't exist or refresh fails — callers
 * should let this propagate; a missing/invalid token isn't something we
 * can paper over.
 */
async function getValidAccessToken(locationId: string): Promise<string> {
  const row = await prisma.ghlLocation.findUnique({ where: { locationId } });
  if (!row) {
    throw new Error(`GhlLocation not found for locationId=${locationId}`);
  }

  const msToExpiry = row.tokenExpiresAt.getTime() - Date.now();
  if (msToExpiry > REFRESH_LEAD_MS) {
    return decryptKey(row.accessToken);
  }

  // Token is expired or about to expire — refresh it.
  const refreshToken = decryptKey(row.refreshToken);
  const next = await refreshAccessToken(refreshToken);

  await prisma.ghlLocation.update({
    where: { locationId },
    data: {
      accessToken: encryptKey(next.access_token),
      refreshToken: encryptKey(next.refresh_token),
      tokenExpiresAt: new Date(Date.now() + next.expires_in * 1000),
      scopes: next.scope,
    },
  });

  return next.access_token;
}

/**
 * Authenticated fetch against the HighLevel API. `path` is a leading-slash
 * path like `/locations/{id}` — the base URL is prepended.
 *
 * Returns the raw Response so callers can decide JSON vs. text vs. status
 * inspection. Stamps `lastSyncAt` on 2xx so admins can see the connection
 * is still alive.
 */
export async function crmFetch(
  locationId: string,
  path: string,
  init: RequestInit = {}
): Promise<Response> {
  const token = await getValidAccessToken(locationId);

  const headers = new Headers(init.headers);
  headers.set("Authorization", `Bearer ${token}`);
  headers.set("Accept", "application/json");
  // Required on every v2 endpoint — without it, responses fall back to
  // an inconsistent v1 shape.
  headers.set("Version", "2021-07-28");
  if (init.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  const res = await fetch(`${API_BASE}${path}`, { ...init, headers });

  if (res.ok) {
    // Fire-and-forget — we don't want a slow DB write to block the API
    // response, and a missed lastSyncAt isn't worth surfacing.
    prisma.ghlLocation
      .update({
        where: { locationId },
        data: { lastSyncAt: new Date() },
      })
      .catch(() => {});
  }

  return res;
}

/** Convenience wrapper that JSON-decodes the response and throws on
 *  non-2xx with the HighLevel error body inlined for debugging. */
export async function crmFetchJson<T = unknown>(
  locationId: string,
  path: string,
  init: RequestInit = {}
): Promise<T> {
  const res = await crmFetch(locationId, path, init);
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(
      `HighLevel ${init.method ?? "GET"} ${path} → ${res.status}: ${text || res.statusText}`
    );
  }
  return (await res.json()) as T;
}
