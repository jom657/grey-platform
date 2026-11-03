// Facebook redirects here after the team member signs in. Verifies the signed
// state against the signed-in user, then saves the Page (one Page) or keeps the
// user token so the team can pick the Page in Blog settings (several Pages).
import { type NextRequest } from "next/server";
import { verifyOAuthState } from "@/lib/oauth-state";
import { exchangeCodeForUserToken, listPages } from "@/lib/meta/oauth";
import { saveMetaPage, savePendingUserToken } from "@/lib/meta/connection";
import { metaConnectErrorCode } from "@/lib/meta/connect-messages";
import { signedInManager } from "../../../youtube/redirect";
import { metaRedirect } from "../../redirect";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const url = new URL(req.url);
  const state = verifyOAuthState("meta", url.searchParams.get("state") ?? "");
  if (!state) return metaRedirect(req, "error", "expired");

  const user = await signedInManager();
  if (!user || user.id !== state.userId || !user.isManager) return metaRedirect(req, "error", "wrong_user");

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
