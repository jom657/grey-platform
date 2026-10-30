import { NextResponse, type NextRequest } from "next/server";
import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import type { ConnectErrorCode } from "@/lib/youtube/connect-messages";

/** Back to Tools → Content with a one-time toast (YoutubeConnectToast). Codes only, never free text. */
export function youtubeRedirect(req: NextRequest, status: "connected" | "error", code?: ConnectErrorCode): NextResponse {
  const url = new URL("/tools/content", req.url);
  url.searchParams.set("tab", "posts");
  url.searchParams.set("youtube", status);
  if (code) url.searchParams.set("code", code);
  return NextResponse.redirect(url);
}

/** The signed-in user when they're an admin or manager (role read from the DB, not the token). */
export async function signedInManager(): Promise<{ id: string; isManager: boolean } | null> {
  const id = (await auth())?.user?.id;
  if (!id) return null;
  const u = await prisma.user.findUnique({ where: { id }, select: { role: true } });
  return { id, isManager: u?.role === "ADMIN" || u?.role === "MANAGER" };
}
