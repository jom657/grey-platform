// Start connecting an agency's own Facebook login (Settings → Agencies → Meta), for
// every agency, Magnet included. Uses the platform Meta app (PLATFORM_META_APP_*);
// unset → refused. Team roles only; the signed state binds the callback to this
// agency and this team member. Reconnect flags and publish guards are Task F1.
import { NextResponse, type NextRequest } from "next/server";
import prisma from "@/lib/prisma";
import { appUrl } from "@/lib/app-url";
import { isMetaConfigured } from "@/lib/meta/graph";
import { AGENCY_META_PURPOSE, buildMetaAuthUrl } from "@/lib/meta/oauth";
import { signOAuthState } from "@/lib/oauth-state";
import { signedInTeamUser } from "../../../youtube/redirect";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const user = await signedInTeamUser();
  if (!user) return NextResponse.redirect(new URL("/login", req.url));
  if (!user.isTeam) return new NextResponse("Only team members can connect agency accounts", { status: 403 });

  const agencyId = new URL(req.url).searchParams.get("agencyId") ?? "";
  const agency = agencyId ? await prisma.agency.findUnique({ where: { id: agencyId }, select: { id: true } }) : null;
  if (!agency) return new NextResponse("Agency not found", { status: 404 });
  if (!isMetaConfigured()) return NextResponse.redirect(appUrl(`/admin/agencies/${agency.id}?meta=not_configured`));

  return NextResponse.redirect(
    buildMetaAuthUrl(signOAuthState(AGENCY_META_PURPOSE, { clientAccountId: agency.id, userId: user.id })),
  );
}
