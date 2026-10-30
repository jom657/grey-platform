// Google redirects here after the team member picks the client's channel.
// Verifies the signed state against the signed-in user, stores the encrypted
// refresh token and the channel, then goes back to Tools → Content.
import { type NextRequest } from "next/server";
import { exchangeCode, verifyState } from "@/lib/youtube/oauth";
import { fetchMyChannel, saveConnection } from "@/lib/youtube/connection";
import { signedInManager, youtubeRedirect } from "../../redirect";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const url = new URL(req.url);
  const state = verifyState(url.searchParams.get("state") ?? "");
  if (!state) return youtubeRedirect(req, "error", "Link expired, try again");

  const user = await signedInManager();
  if (!user || user.id !== state.userId || !user.isManager)
    return youtubeRedirect(req, "error", "Sign in as the person who started the connection, then try again");

  if (url.searchParams.get("error")) return youtubeRedirect(req, "error", "Cancelled");
  const code = url.searchParams.get("code");
  if (!code) return youtubeRedirect(req, "error", "Google sent no code, try again");

  try {
    const tokens = await exchangeCode(code);
    const channel = await fetchMyChannel(tokens.accessToken);
    await saveConnection(state.clientAccountId, user.id, tokens.refreshToken, channel);
    return youtubeRedirect(req, "connected", `Connected ${channel.channelTitle}`);
  } catch (e) {
    return youtubeRedirect(req, "error", e instanceof Error ? e.message : String(e));
  }
}
