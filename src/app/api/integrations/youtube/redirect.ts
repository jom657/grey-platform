import { NextResponse, type NextRequest } from "next/server";
import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";

/** Back to Tools → Content with a one-time toast (YoutubeConnectToast). */
export function youtubeRedirect(req: NextRequest, status: "connected" | "error", message: string): NextResponse {
  const url = new URL("/tools/content", req.url);
  url.searchParams.set("tab", "posts");
  url.searchParams.set("youtube", status);
  url.searchParams.set("message", message.slice(0, 200));
  return NextResponse.redirect(url);
}

/** The signed-in user when they're an admin or manager (role read from the DB, not the token). */
export async function signedInManager(): Promise<{ id: string; isManager: boolean } | null> {
  const id = (await auth())?.user?.id;
  if (!id) return null;
  const u = await prisma.user.findUnique({ where: { id }, select: { role: true } });
  return { id, isManager: u?.role === "ADMIN" || u?.role === "MANAGER" };
}
