// HighLevel OAuth helpers — install-URL builder, code→token exchange,
// refresh-token flow.
//
// Endpoint reference (HighLevel API v2):
//   Authorize: https://marketplace.gohighlevel.com/oauth/chooselocation
//   Token:     https://services.leadconnectorhq.com/oauth/token
//
// All env-var reads live here so the rest of the module can treat the
// integration as either "configured" or not via `isCrmConfigured()`.

import type { GhlTokenResponse } from "./types";

const AUTHORIZE_URL =
  "https://marketplace.gohighlevel.com/oauth/chooselocation";
const TOKEN_URL = "https://services.leadconnectorhq.com/oauth/token";

/** Scopes we request at install time. Keep this in sync with what's
 *  selected in the Marketplace portal — if portal has fewer, GHL returns
 *  an `invalid_scope` error during the redirect step.
 *
 *  Ordered roughly by feature group so it's easy to eyeball during code
 *  review. The actual install URL joins these with spaces. */
export const REQUESTED_SCOPES = [
  // Token minting (agency-wide install)
  "oauth.readonly",
  "oauth.write",
  // Locations (read sub-account metadata after install)
  "locations.readonly",
  // Conversations / messages (Messages Inbox)
  "conversations.readonly",
  "conversations.write",
  "conversations/message.readonly",
  "conversations/message.write",
  // Calendar / appointments
  "calendars.readonly",
  "calendars.write",
  "calendars/events.readonly",
  "calendars/events.write",
  // Contacts (for @-mention / contact timeline + opportunities later)
  "contacts.readonly",
  "contacts.write",
  // Forms (used by the analytics reconciliation worker)
  "forms.readonly",
  // Opportunities (Phase 3+)
  "opportunities.readonly",
  // Users (so we can map appointments to assigned GHL users)
  "users.readonly",
  // Social Planner (agent social posts through HighLevel, W3 Task 10). The Marketplace app must list
  // these scopes too, and existing installs must re-authorize to be granted them.
  "socialplanner/post.write",
  "socialplanner/account.readonly",
  "medias.write",
];

/** True when all three env vars needed for an install round-trip are set.
 *  Used by the admin UI to swap the install button for a setup notice. */
export function isCrmConfigured(): boolean {
  return Boolean(
    process.env.GHL_CLIENT_ID &&
      process.env.GHL_CLIENT_SECRET &&
      getRedirectUri()
  );
}

/** Computes the redirect URI from NEXT_PUBLIC_APP_URL so dev/prod both
 *  resolve correctly without separate env vars.
 *
 *  GHL requires this to match a Redirect URL whitelisted in the
 *  Marketplace portal exactly — protocol, host, and path — so we
 *  defensively strip any trailing slash from NEXT_PUBLIC_APP_URL. */
export function getRedirectUri(): string {
  const base = (process.env.NEXT_PUBLIC_APP_URL || "").replace(/\/$/, "");
  if (!base) return "";
  return `${base}/api/integrations/crm/oauth/callback`;
}

/** Builds the consent URL that kicks off the install. The admin page
 *  renders a button that opens this in a new tab. */
export function buildInstallUrl(state?: string): string {
  const clientId = process.env.GHL_CLIENT_ID;
  if (!clientId) throw new Error("GHL_CLIENT_ID is not set");

  const params = new URLSearchParams({
    response_type: "code",
    redirect_uri: getRedirectUri(),
    client_id: clientId,
    scope: REQUESTED_SCOPES.join(" "),
  });
  if (state) params.set("state", state);

  return `${AUTHORIZE_URL}?${params.toString()}`;
}

/** Exchanges an authorization code (from the callback query) for an
 *  access + refresh token pair. Throws on any non-2xx so the route can
 *  surface a meaningful error to the installer. */
export async function exchangeCodeForToken(
  code: string
): Promise<GhlTokenResponse> {
  return await postToken({
    grant_type: "authorization_code",
    code,
    redirect_uri: getRedirectUri(),
  });
}

/** Uses a stored refresh_token to mint a fresh access_token. Called by
 *  the API client wrapper before any outbound HighLevel call when the
 *  stored token is within 60s of expiry. */
export async function refreshAccessToken(
  refreshToken: string
): Promise<GhlTokenResponse> {
  return await postToken({
    grant_type: "refresh_token",
    refresh_token: refreshToken,
  });
}

/** Shared POST helper for both grant types. Form-encoded per OAuth 2 spec
 *  — GHL rejects JSON bodies here. */
async function postToken(
  body: Record<string, string>
): Promise<GhlTokenResponse> {
  const clientId = process.env.GHL_CLIENT_ID;
  const clientSecret = process.env.GHL_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    throw new Error("GHL_CLIENT_ID / GHL_CLIENT_SECRET not configured");
  }

  const form = new URLSearchParams({
    client_id: clientId,
    client_secret: clientSecret,
    ...body,
  });

  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Accept: "application/json",
      // GHL requires this header on v2 endpoints; without it some
      // responses fall back to a stripped v1 shape we don't model.
      Version: "2021-07-28",
    },
    body: form.toString(),
  });

  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(
      `GHL token endpoint ${res.status}: ${text || res.statusText}`
    );
  }

  return (await res.json()) as GhlTokenResponse;
}
