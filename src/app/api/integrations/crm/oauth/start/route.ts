// Start connecting HighLevel (Admin → Integrations → HighLevel → Install). ADMIN only.
import { buildInstallUrl, isCrmConfigured } from "@/lib/crm/oauth";
import { signOAuthState } from "@/lib/oauth-state";
import { NextResponse } from "next/server";
import { INSTALL_COOKIE, INSTALL_PURPOSE, installCookieOptions, redirectWithStatus, requireInstaller } from "../shared";

export const dynamic = "force-dynamic";

export async function GET() {
  const who = await requireInstaller();
  if ("refused" in who) return who.refused;
  if (!isCrmConfigured()) return redirectWithStatus("error", "HighLevel isn't set up on the server yet.");

  // An install covers sub-accounts, not one client, so there is no client to bind.
  const state = signOAuthState(INSTALL_PURPOSE, { clientAccountId: "none", userId: who.userId });
  const res = NextResponse.redirect(buildInstallUrl(state));
  res.cookies.set(INSTALL_COOKIE, state, { ...installCookieOptions, maxAge: 600 });
  return res;
}
