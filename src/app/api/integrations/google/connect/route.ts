// Start connecting an agency's Google login: from the team's agency page, from an
// agency user's own portal (their agency, whatever the query says), or from a
// team viewer in the portal (`host=portal`, the agency picked in the switcher).
import { NextResponse, type NextRequest } from "next/server";
import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { appUrl } from "@/lib/app-url";
import { connectReturnPath, resolveConnectActor } from "@/lib/agencies/connect-actor";
import {
  agencyMayConnect,
  buildAgencyGoogleAuthUrl,
  googleClientFor,
  isAgencyGoogleService,
  signAgencyGoogleState,
} from "@/lib/agencies/google-oauth";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const actor = await resolveConnectActor(req);
  if (!actor) {
    // Signed out (outside the portal): sign in first, as before. A signed-in user without the
    // right (a team MEMBER in the portal, a non-team role): a plain refusal.
    const signedOut = new URL(req.url).searchParams.get("host") !== "portal" && !(await auth())?.user?.id;
    if (signedOut) return NextResponse.redirect(new URL("/login", req.url));
    return new NextResponse("Only the agency, or admins and managers, can connect agency accounts", { status: 403 });
  }

  const params = new URL(req.url).searchParams;
  const service = params.get("service");
  if (!isAgencyGoogleService(service)) return new NextResponse("Unknown service", { status: 400 });

  // Agency and portal sessions: the agency comes from the session, never the query.
  const agencyId = actor.agencyId;
  const agency = agencyId
    ? await prisma.agency.findUnique({ where: { id: agencyId }, select: { id: true, kind: true } })
    : null;
  if (!agency) return new NextResponse("Agency not found", { status: 400 });
  if (!agencyMayConnect(agency.kind, service)) {
    return new NextResponse("White label agencies can't connect their own Drive yet", { status: 400 });
  }

  const managerCustomerId = (params.get("managerCustomerId") ?? "").replace(/\D/g, "");
  if (service === "GOOGLE_ADS" && !managerCustomerId) {
    return new NextResponse("Enter the agency's Google Ads manager account id", { status: 400 });
  }
  if (!googleClientFor(service)) {
    return NextResponse.redirect(appUrl(connectReturnPath(actor.host, agency.id, "google", "not_configured")));
  }

  const state = signAgencyGoogleState({
    agencyId: agency.id,
    service,
    userId: actor.userId,
    ...(service === "GOOGLE_ADS" ? { managerCustomerId } : {}),
    host: actor.host,
  });
  return NextResponse.redirect(buildAgencyGoogleAuthUrl(service, state));
}
