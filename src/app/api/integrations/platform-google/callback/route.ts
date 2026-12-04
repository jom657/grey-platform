// Google sends the platform grey account's sign-in back here, and the platform
// GBP account's (its own state purpose). The signed state says who started it;
// only that admin's session can finish it.
import { NextResponse, type NextRequest } from "next/server";
import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { appUrl } from "@/lib/app-url";
import { clearAgencyGoogleCache } from "@/lib/agencies/google";
import { PLATFORM_FIX_SELECTORS, reconcileAfterFix } from "@/lib/platform-health/after-fix";
import { PlatformMailboxTakenError, savePlatformConnection } from "@/lib/platform/connections";
import { clearPlatformGbpCache, exchangePlatformGbpCode, verifyPlatformGbpState } from "@/lib/platform/gbp-account";
import { clearLoginCache } from "@/lib/platform/client-login";
import {
  clearPlatformGoogleCache,
  exchangePlatformGoogleCode,
  platformAccountAllowed,
  verifyPlatformGoogleState,
} from "@/lib/platform/google";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const params = new URL(req.url).searchParams;
  const rawState = params.get("state") ?? "";
  const gbpState = verifyPlatformGbpState(rawState);
  const state = gbpState ?? verifyPlatformGoogleState(rawState);
  if (!state) return new NextResponse("This sign-in link is invalid or has expired", { status: 400 });

  const session = await auth();
  if (!session?.user?.id) return NextResponse.redirect(new URL("/login", req.url));
  if (session.user.id !== state.userId) {
    return new NextResponse("This sign-in was started by someone else", { status: 403 });
  }
  const user = await prisma.user.findUnique({ where: { id: session.user.id }, select: { role: true } });
  if (user?.role !== "ADMIN") return new NextResponse("Only admins can connect the platform account", { status: 403 });

  const back = (result: string) => NextResponse.redirect(appUrl(`/admin/agencies?platform=${result}`));
  const code = params.get("code");
  if (!code) return back(gbpState ? "gbp_error" : "error");

  if (gbpState) {
    // The platform GBP account: any address the admin picks (Jom, 2026-12-05);
    // it's never a mailbox, so the Gmail rules don't apply.
    try {
      const { refreshToken, email } = await exchangePlatformGbpCode(code);
      await savePlatformConnection("GOOGLE_GBP", { refreshToken }, email);
    } catch (err) {
      console.error("[platform-gbp] connect failed:", err instanceof Error ? err.message : "error");
      return back("gbp_error");
    }
    clearPlatformGbpCache();
    clearLoginCache();
    clearAgencyGoogleCache();
    await reconcileAfterFix(PLATFORM_FIX_SELECTORS);
    return back("gbp_connected");
  }

  try {
    const { refreshToken, email } = await exchangePlatformGoogleCode(code);
    if (!(await platformAccountAllowed(email))) return back("wrong_account");
    await savePlatformConnection("GOOGLE", { refreshToken }, email);
  } catch (err) {
    if (err instanceof PlatformMailboxTakenError) return back("wrong_account");
    console.error("[platform-google] connect failed:", err instanceof Error ? err.message : "error");
    return back("error");
  }
  clearPlatformGoogleCache();
  clearAgencyGoogleCache();
  // The grey account touches every agency: re-check logins, client email and analytics now.
  await reconcileAfterFix(PLATFORM_FIX_SELECTORS);
  return back("connected");
}
