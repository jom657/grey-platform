// HighLevel OAuth callback.
//
// GHL redirects here after the installer clicks "Authorize" on the
// consent screen. We exchange the one-time `code` for access + refresh
// tokens, fetch the location's display name, encrypt the tokens, and
// upsert a `GhlLocation` row.
//
// Path is `/api/integrations/crm/oauth/callback` (not `/ghl/`) — the
// HighLevel Marketplace portal rejects any redirect URL containing
// "ghl", "highlevel", "leadconnector". The route name has to dodge that
// filter even though everything internal stays GHL-prefixed.

import { NextResponse, type NextRequest } from "next/server";
import { encryptKey } from "@/lib/agents/security/crypto";
import prisma from "@/lib/prisma";
import { appUrl } from "@/lib/app-url";
import { exchangeCodeForToken, isCrmConfigured } from "@/lib/crm/oauth";

/** Where the installer lands after a successful (or failed) connect. */
const SETTINGS_URL = "/admin/integrations/crm";

export async function GET(req: NextRequest) {
  const url = new URL(req.url);
  const code = url.searchParams.get("code");
  const error = url.searchParams.get("error");
  const errorDescription = url.searchParams.get("error_description");

  // GHL sends `?error=...&error_description=...` when the user denies
  // consent or the install fails upstream. Forward that to the admin
  // page so it can render an actionable message.
  if (error) {
    return redirectWithStatus(req, "error", errorDescription || error);
  }

  if (!code) {
    return redirectWithStatus(
      req,
      "error",
      "Missing `code` in callback URL — try installing again."
    );
  }

  if (!isCrmConfigured()) {
    return redirectWithStatus(
      req,
      "error",
      "GHL_CLIENT_ID / GHL_CLIENT_SECRET / NEXT_PUBLIC_APP_URL not set on the server."
    );
  }

  try {
    const token = await exchangeCodeForToken(code);
    const locationId = token.locationId || token.companyId;
    if (!locationId) {
      // Neither field set — likely a misconfigured app type. Surface a
      // pointer so the admin knows which knob to flip.
      return redirectWithStatus(
        req,
        "error",
        "Install completed but GHL returned no locationId or companyId. Check the app's Target User / Distribution setting in the Marketplace portal."
      );
    }

    const tokenExpiresAt = new Date(Date.now() + token.expires_in * 1000);

    // Best-effort fetch the location's display name so the admin UI
    // shows something human. If this 4xx's (missing scope, etc.) we
    // still persist the row — the name can be filled in later.
    const name = await fetchLocationName(token.access_token, locationId).catch(
      () => null
    );

    await prisma.ghlLocation.upsert({
      where: { locationId },
      create: {
        locationId,
        companyId: token.companyId ?? null,
        name,
        accessToken: encryptKey(token.access_token),
        refreshToken: encryptKey(token.refresh_token),
        tokenExpiresAt,
        scopes: token.scope,
        userType: token.userType,
      },
      update: {
        // Re-install / re-consent flow: refresh tokens + scopes, leave
        // the existing project/client linkages intact.
        accessToken: encryptKey(token.access_token),
        refreshToken: encryptKey(token.refresh_token),
        tokenExpiresAt,
        scopes: token.scope,
        userType: token.userType,
        companyId: token.companyId ?? null,
        ...(name ? { name } : {}),
      },
    });

    return redirectWithStatus(
      req,
      "success",
      name ? `Connected ${name}` : `Connected location ${locationId}`
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return redirectWithStatus(req, "error", message);
  }
}

/** Fetches the human-readable name of a location using a fresh token.
 *  Separate one-shot call instead of going through `crmFetch` because at
 *  this point the row hasn't been persisted yet. */
async function fetchLocationName(
  accessToken: string,
  locationId: string
): Promise<string | null> {
  const res = await fetch(
    `https://services.leadconnectorhq.com/locations/${locationId}`,
    {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Version: "2021-07-28",
        Accept: "application/json",
      },
    }
  );
  if (!res.ok) return null;
  const json = (await res.json()) as { location?: { name?: string } };
  return json.location?.name ?? null;
}

function redirectWithStatus(
  req: NextRequest,
  status: "success" | "error",
  message: string
): NextResponse {
  const url = appUrl(SETTINGS_URL);
  url.searchParams.set("status", status);
  url.searchParams.set("message", message);
  return NextResponse.redirect(url);
}
