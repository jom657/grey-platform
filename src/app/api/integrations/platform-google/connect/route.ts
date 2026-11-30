// Start connecting the platform grey Google account (Settings → Agencies). ADMIN only.
import { NextResponse, type NextRequest } from "next/server";
import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { buildPlatformGoogleAuthUrl, platformGoogleClient, signPlatformGoogleState } from "@/lib/platform/google";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.redirect(new URL("/login", req.url));
  const user = await prisma.user.findUnique({ where: { id: session.user.id }, select: { role: true } });
  if (user?.role !== "ADMIN") return new NextResponse("Only admins can connect the platform account", { status: 403 });
  if (!platformGoogleClient()) {
    return NextResponse.redirect(new URL("/admin/agencies?platform=not_configured", req.url));
  }
  return NextResponse.redirect(buildPlatformGoogleAuthUrl(signPlatformGoogleState(session.user.id)));
}
