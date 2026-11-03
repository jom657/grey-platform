// Start connecting a client's Facebook Page + Instagram (Blog settings → Connect Facebook).
// Admins + managers only; the signed state binds the callback to this client and user.
import { NextResponse, type NextRequest } from "next/server";
import prisma from "@/lib/prisma";
import { isMetaConfigured } from "@/lib/meta/graph";
import { buildMetaAuthUrl } from "@/lib/meta/oauth";
import { signOAuthState } from "@/lib/oauth-state";
import { signedInManager } from "../../youtube/redirect";
import { metaRedirect } from "../redirect";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const user = await signedInManager();
  if (!user) return NextResponse.redirect(new URL("/login", req.url));
  if (!user.isManager) return new NextResponse("Only admins and managers can connect Facebook", { status: 403 });

  const clientAccountId = new URL(req.url).searchParams.get("clientAccountId") ?? "";
  const client = clientAccountId ? await prisma.clientAccount.findUnique({ where: { id: clientAccountId }, select: { id: true } }) : null;
  if (!client) return new NextResponse("Client not found", { status: 404 });
  if (!isMetaConfigured()) return metaRedirect(req, "error", "not_configured");

  return NextResponse.redirect(buildMetaAuthUrl(signOAuthState("meta", { clientAccountId, userId: user.id })));
}
