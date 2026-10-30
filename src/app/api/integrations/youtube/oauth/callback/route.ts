// Google redirects here after the team member picks the client's channel.
// Verifies the signed state against the signed-in user, stores the encrypted
// refresh token and the channel, then goes back to Tools → Content.
import { type NextRequest } from "next/server";
import { exchangeCode, verifyState } from "@/lib/youtube/oauth";
import { fetchMyChannel, saveConnection } from "@/lib/youtube/connection";
import { connectErrorCode } from "@/lib/youtube/connect-messages";
import { signedInManager, youtubeRedirect } from "../../redirect";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const url = new URL(req.url);
  const state = verifyState(url.searchParams.get("state") ?? "");
  if (!state) return youtubeRedirect(req, "error", "expired");

  const user = await signedInManager();
  if (!user || user.id !== state.userId || !user.isManager) return youtubeRedirect(req, "error", "wrong_user");

  if (url.searchParams.get("error")) return youtubeRedirect(req, "error", "cancelled");
  const code = url.searchParams.get("code");
  if (!code) return youtubeRedirect(req, "error", "no_code");

  try {
    const tokens = await exchangeCode(code);
    const channel = await fetchMyChannel(tokens.accessToken);
    await saveConnection(state.clientAccountId, user.id, tokens.refreshToken, channel);
    return youtubeRedirect(req, "connected");
  } catch (e) {
    console.error("[youtube] connect failed:", e);
    return youtubeRedirect(req, "error", connectErrorCode(e));
  }
}
