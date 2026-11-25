// Start connecting a client's LinkedIn / Pinterest / X / WordPress.com / Blogger /
// Tumblr (Blog settings → Connect). Team only; the signed state binds the
// callback to this client, user and provider. (Meta, YouTube, GHL and Google
// keep their own static routes, which take precedence over this one.)
import { createHash, randomBytes } from "crypto";
import { NextResponse, type NextRequest } from "next/server";
import prisma from "@/lib/prisma";
import { signOAuthState } from "@/lib/oauth-state";
import { appCreds, getSocialProvider, socialRedirectUri } from "@/lib/social/providers";
import { isWhiteLabelClient } from "@/lib/social/connection";
import { signedInTeamUser } from "../../youtube/redirect";
import { pkceCookieName, socialRedirect } from "../redirect";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest, { params }: { params: Promise<{ provider: string }> }) {
  const { provider: id } = await params;
  const p = getSocialProvider(id);
  if (!p) return new NextResponse("Not found", { status: 404 });

  const user = await signedInTeamUser();
  if (!user) return NextResponse.redirect(new URL("/login", req.url));
  if (!user.isTeam) return new NextResponse(`Only team members can connect ${p.label}`, { status: 403 });

  const clientAccountId = new URL(req.url).searchParams.get("clientAccountId") ?? "";
  const client = clientAccountId ? await prisma.clientAccount.findUnique({ where: { id: clientAccountId }, select: { id: true } }) : null;
  if (!client) return new NextResponse("Client not found", { status: 404 });
  if (await isWhiteLabelClient(clientAccountId)) return socialRedirect(p.id, "error", "white_label");

  const creds = appCreds(p);
  if (!creds) return socialRedirect(p.id, "error", "not_configured");

  const state = signOAuthState(`social:${p.id}`, { clientAccountId, userId: user.id });
  if (!p.usesPkce) return NextResponse.redirect(p.authUrl({ creds, redirectUri: socialRedirectUri(p), state }));

  const verifier = randomBytes(32).toString("base64url");
  const codeChallenge = createHash("sha256").update(verifier).digest("base64url");
  const res = NextResponse.redirect(p.authUrl({ creds, redirectUri: socialRedirectUri(p), state, codeChallenge }));
  res.cookies.set(pkceCookieName(p.id), verifier, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: `/api/integrations/${p.id}/oauth/callback`,
    maxAge: 600,
  });
  return res;
}
