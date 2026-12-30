import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { appUrl } from "@/lib/app-url";

/** Proof that this browser started the install here (signOAuthState, 10 minutes). HighLevel doesn't
 *  document that it hands `state` back, so the proof travels in this cookie, not in the address. */
export const INSTALL_COOKIE = "crm_install";
export const INSTALL_PURPOSE = "crm";
export const installCookieOptions = {
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: "lax",
  path: "/api/integrations/crm/oauth",
} as const;

/** The signed-in ADMIN's id, or the answer for anyone else. */
export async function requireInstaller(): Promise<{ userId: string } | { refused: NextResponse }> {
  const user = (await auth())?.user;
  if (!user?.id) return { refused: NextResponse.redirect(appUrl("/login")) };
  if (user.role !== "ADMIN") return { refused: new NextResponse("Only admins can connect HighLevel", { status: 403 }) };
  return { userId: user.id };
}

/** Back to the HighLevel settings page, which shows the message. */
export function redirectWithStatus(status: "success" | "error", message: string): NextResponse {
  const url = appUrl("/admin/integrations/crm");
  url.searchParams.set("status", status);
  url.searchParams.set("message", message);
  return NextResponse.redirect(url);
}
