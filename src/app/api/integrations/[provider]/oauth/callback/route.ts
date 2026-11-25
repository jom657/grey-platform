// The provider redirects here after the team member signs in
// (https://magnetos.io/api/integrations/<provider>/oauth/callback, the redirect
// URL registered on each developer app). Verifies the signed state against the
// signed-in user, then saves the login and, when there's one, the target.
import { type NextRequest } from "next/server";
import { verifyOAuthState } from "@/lib/oauth-state";
import { appCreds, getSocialProvider, socialRedirectUri } from "@/lib/social/providers";
import { isWhiteLabelClient, saveSocialLogin } from "@/lib/social/connection";
import { signedInTeamUser } from "../../../youtube/redirect";
import { pkceCookieName, socialRedirect } from "../../redirect";
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest, { params }: { params: Promise<{ provider: string }> }) {
  const { provider: id } = await params;
  const p = getSocialProvider(id);
  if (!p) return new NextResponse("Not found", { status: 404 });

  const url = new URL(req.url);
  const state = verifyOAuthState(`social:${p.id}`, url.searchParams.get("state") ?? "");
  if (!state) return socialRedirect(p.id, "error", "expired");

  const user = await signedInTeamUser();
  if (!user || user.id !== state.userId || !user.isTeam) return socialRedirect(p.id, "error", "wrong_user");

  if (url.searchParams.get("error")) return socialRedirect(p.id, "error", "cancelled");
  const code = url.searchParams.get("code");
  if (!code) return socialRedirect(p.id, "error", "no_code");

  const creds = appCreds(p);
  if (!creds) return socialRedirect(p.id, "error", "not_configured");
  if (await isWhiteLabelClient(state.clientAccountId)) return socialRedirect(p.id, "error", "white_label");

  const codeVerifier = p.usesPkce ? req.cookies.get(pkceCookieName(p.id))?.value : undefined;
  if (p.usesPkce && !codeVerifier) return socialRedirect(p.id, "error", "expired");

  try {
    const tokens = await p.exchangeCode({ creds, redirectUri: socialRedirectUri(p), code, codeVerifier });
    const account = await p.account(tokens.accessToken);
    const targets = await p.targets(tokens.accessToken, account, tokens);
    if (targets.length === 0) return socialRedirect(p.id, "error", "no_targets");
    const result = await saveSocialLogin(p, state.clientAccountId, user.id, tokens, account, targets);
    const res = socialRedirect(p.id, result);
    if (p.usesPkce) res.cookies.delete(pkceCookieName(p.id));
    return res;
  } catch (e) {
    console.error(`[social:${p.id}] connect failed:`, e);
    return socialRedirect(p.id, "error", "failed");
  }
}
