// Start connecting HighLevel (Admin → Integrations → HighLevel → Install). ADMIN only.
import { buildInstallUrl, isCrmConfigured } from "@/lib/crm/oauth";
import { signOAuthState } from "@/lib/oauth-state";
import { NextResponse, type NextRequest } from "next/server";
import { INSTALL_COOKIE, INSTALL_PURPOSE, installCookieOptions, redirectWithStatus, requireInstaller } from "../shared";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const who = await requireInstaller();
  if ("refused" in who) return who.refused;
  if (!isCrmConfigured()) return redirectWithStatus("error", "HighLevel isn't set up on the server yet.");

  // Only a click on our own page starts one. Otherwise another site could open this address in an admin's
  // browser and then send it to the callback with a code of its own.
  if (req.headers.get("sec-fetch-site") !== "same-origin") {
    return redirectWithStatus("error", "Start from this page: click Install on HighLevel.");
  }

  // An install covers sub-accounts, not one client, so there is no client to bind.
  const state = signOAuthState(INSTALL_PURPOSE, { clientAccountId: "none", userId: who.userId });
  const res = NextResponse.redirect(buildInstallUrl(state));
  res.cookies.set(INSTALL_COOKIE, state, { ...installCookieOptions, maxAge: 600 });
  return res;
}
