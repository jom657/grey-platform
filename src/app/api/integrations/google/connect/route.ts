// Start connecting an agency's Google login (Settings → Agencies).
import { NextResponse, type NextRequest } from "next/server";
import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import {
  buildAgencyGoogleAuthUrl,
  googleClientFor,
  isAgencyGoogleService,
  signAgencyGoogleState,
} from "@/lib/agencies/google-oauth";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.redirect(new URL("/login", req.url));
  const user = await prisma.user.findUnique({ where: { id: session.user.id }, select: { role: true } });
  if (user?.role !== "ADMIN" && user?.role !== "MANAGER" && user?.role !== "MEMBER") {
    return new NextResponse("Only admins and managers can connect agency accounts", { status: 403 });
  }

  const params = new URL(req.url).searchParams;
  const service = params.get("service");
  if (!isAgencyGoogleService(service)) return new NextResponse("Unknown service", { status: 400 });

  const agencyId = params.get("agencyId") ?? "";
  const agency = agencyId
    ? await prisma.agency.findUnique({ where: { id: agencyId }, select: { kind: true } })
    : null;
  if (!agency || agency.kind !== "WHITE_LABEL") {
    return new NextResponse("Only white label agencies connect their own Google login", { status: 400 });
  }

  const managerCustomerId = (params.get("managerCustomerId") ?? "").replace(/\D/g, "");
  if (service === "GOOGLE_ADS" && !managerCustomerId) {
    return new NextResponse("Enter the agency's Google Ads manager account id", { status: 400 });
  }
  if (!googleClientFor(service)) {
    return NextResponse.redirect(new URL(`/admin/agencies/${agencyId}?google=not_configured`, req.url));
  }

  const state = signAgencyGoogleState({
    agencyId,
    service,
    userId: session.user.id,
    ...(service === "GOOGLE_ADS" ? { managerCustomerId } : {}),
  });
  return NextResponse.redirect(buildAgencyGoogleAuthUrl(service, state));
}
