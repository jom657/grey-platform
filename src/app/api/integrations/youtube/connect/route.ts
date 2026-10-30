// Start connecting a client's YouTube channel (Blog settings → Connect YouTube).
// Admins + managers only; the signed state binds the callback to this client and user.
import { NextResponse, type NextRequest } from "next/server";
import prisma from "@/lib/prisma";
import { buildAuthUrl, isYoutubeUploadConfigured, signState } from "@/lib/youtube/oauth";
import { signedInManager, youtubeRedirect } from "../redirect";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const user = await signedInManager();
  if (!user) return NextResponse.redirect(new URL("/login", req.url));
  if (!user.isManager) return new NextResponse("Only admins and managers can connect YouTube", { status: 403 });

  const clientAccountId = new URL(req.url).searchParams.get("clientAccountId") ?? "";
  const client = clientAccountId ? await prisma.clientAccount.findUnique({ where: { id: clientAccountId }, select: { id: true } }) : null;
  if (!client) return new NextResponse("Client not found", { status: 404 });
  if (!isYoutubeUploadConfigured()) return youtubeRedirect(req, "error", "YouTube isn't set up yet");

  return NextResponse.redirect(buildAuthUrl(signState({ clientAccountId, userId: user.id })));
}
