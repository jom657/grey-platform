// Facebook redirects here after the team member (or, for an agency's own login,
// the agency user) signs in. Verifies the signed
// state against the signed-in user, then either:
// - a client's Page (purpose "meta"): saves the Page (one Page) or keeps the user
//   token so the team can pick the Page in Blog settings (several Pages);
// - an agency's own Facebook login (purpose "agency-meta", agency page Meta card):
//   keeps the long-lived user token as the agency's META connection. Started
//   from the portal (state host "portal"), the portal session must match.
import { NextResponse, type NextRequest } from "next/server";
import { verifyOAuthState } from "@/lib/oauth-state";
import { appUrl } from "@/lib/app-url";
import { saveConnection } from "@/lib/agencies/connections";
import { connectReturnPath, portalSessionMatches } from "@/lib/agencies/connect-actor";
import { AGENCY_META_PURPOSE, exchangeCodeForUserToken, listPages } from "@/lib/meta/oauth";
import { saveMetaPage, savePendingUserToken } from "@/lib/meta/connection";
import { metaConnectErrorCode } from "@/lib/meta/connect-messages";
import { signedInTeamUser } from "../../../youtube/redirect";
import { metaRedirect } from "../../redirect";
import { reconcileAfterFix } from "@/lib/platform-health/after-fix";

export const dynamic = "force-dynamic";

async function agencyCallback(
  url: URL,
  state: { clientAccountId: string; userId: string; extra?: Record<string, string> },
) {
  const agencyId = state.clientAccountId;
  // "portal" = started from the portal; anything else (or none, states signed
  // before the portal could connect) is the team's agency page.
  const host = state.extra?.host === "portal" ? "portal" : "admin";
  const back = (r: string) => NextResponse.redirect(appUrl(connectReturnPath(host, agencyId, "meta", r)));
  if (host === "portal") {
    // The signed-in agency user, or a team viewer with write rights, must be the
    // one who started it, in the same agency.
    if (!(await portalSessionMatches({ userId: state.userId, agencyId }))) return back("error");
  } else {
    const user = await signedInTeamUser();
    if (!user || user.id !== state.userId || !user.isTeam) return back("error");
  }
  const code = url.searchParams.get("code");
  if (url.searchParams.get("error") || !code) return back("error");
  try {
    const userToken = await exchangeCodeForUserToken(code);
    const pages = await listPages(userToken);
    const label = pages.length === 1 ? pages[0].name : `${pages.length} Pages`;
    await saveConnection(agencyId, "META", { userToken }, label);
    await reconcileAfterFix([{ part: "logins", agencyId }]);
    return back("connected");
  } catch (e) {
    console.error("[meta] agency connect failed:", e instanceof Error ? e.message : "error");
    return back("error");
  }
}

export async function GET(req: NextRequest) {
  const url = new URL(req.url);
  const rawState = url.searchParams.get("state") ?? "";
  const agencyState = verifyOAuthState(AGENCY_META_PURPOSE, rawState);
  if (agencyState) return agencyCallback(url, agencyState);

  const state = verifyOAuthState("meta", rawState);
  if (!state) return metaRedirect(req, "error", "expired");

  const user = await signedInTeamUser();
  if (!user || user.id !== state.userId || !user.isTeam) return metaRedirect(req, "error", "wrong_user");

  if (url.searchParams.get("error")) return metaRedirect(req, "error", "cancelled");
  const code = url.searchParams.get("code");
  if (!code) return metaRedirect(req, "error", "no_code");

  try {
    const userToken = await exchangeCodeForUserToken(code);
    const pages = await listPages(userToken);
    if (pages.length === 0) return metaRedirect(req, "error", "no_pages");
    if (pages.length === 1) {
      await saveMetaPage(state.clientAccountId, user.id, pages[0]);
      return metaRedirect(req, "connected");
    }
    await savePendingUserToken(state.clientAccountId, user.id, userToken);
    return metaRedirect(req, "pick");
  } catch (e) {
    console.error("[meta] connect failed:", e);
    return metaRedirect(req, "error", metaConnectErrorCode(e));
  }
}
