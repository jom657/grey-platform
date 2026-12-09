// Start connecting an agency's own Facebook login, for every agency, Magnet
// included: from the team's agency page (team roles, agencyId from the query),
// from an agency user's own portal (their agency, whatever the query says), or
// from a team viewer in the portal (`host=portal`, the picked agency, ADMIN /
// MANAGER only). Uses the platform Meta app (PLATFORM_META_APP_*); unset →
// refused. The signed state binds the callback to this agency, this user and
// where it started. Reconnect flags and publish guards are Task F1.
import { NextResponse, type NextRequest } from "next/server";
import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { appUrl } from "@/lib/app-url";
import { connectReturnPath, resolveConnectActor } from "@/lib/agencies/connect-actor";
import { isMetaConfigured } from "@/lib/meta/graph";
import { AGENCY_META_PURPOSE, buildMetaAuthUrl } from "@/lib/meta/oauth";
import { signOAuthState } from "@/lib/oauth-state";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const actor = await resolveConnectActor(req);
  if (!actor) {
    // Signed out (outside the portal): sign in first, as before. A signed-in user without the
    // right (a team MEMBER in the portal, a non-team role): a plain refusal.
    const signedOut = new URL(req.url).searchParams.get("host") !== "portal" && !(await auth())?.user?.id;
    if (signedOut) return NextResponse.redirect(new URL("/login", req.url));
    return new NextResponse("Only the agency, or the team, can connect agency accounts", { status: 403 });
  }

  // Agency and portal sessions: the agency comes from the session, never the query.
  const agencyId = actor.agencyId;
  const agency = agencyId ? await prisma.agency.findUnique({ where: { id: agencyId }, select: { id: true } }) : null;
  if (!agency) return new NextResponse("Agency not found", { status: 404 });
  if (!isMetaConfigured()) {
    return NextResponse.redirect(appUrl(connectReturnPath(actor.host, agency.id, "meta", "not_configured")));
  }

  return NextResponse.redirect(
    buildMetaAuthUrl(
      signOAuthState(AGENCY_META_PURPOSE, { clientAccountId: agency.id, userId: actor.userId, extra: { host: actor.host } }),
    ),
  );
}
