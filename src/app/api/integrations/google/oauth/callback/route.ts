// Google sends the agency's sign-in back here. The signed state says which agency
// and service, and who started it; the token is only saved for that person.
import { NextResponse, type NextRequest } from "next/server";
import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { saveConnection } from "@/lib/agencies/connections";
import { clearAgencyGoogleCache } from "@/lib/agencies/google";
import { exchangeAgencyGoogleCode, verifyAgencyGoogleState } from "@/lib/agencies/google-oauth";
import { pushAgencyGbpIds } from "@/lib/clients/sync-magnet";

export const dynamic = "force-dynamic";

const ACCOUNTS_URL = "https://mybusinessaccountmanagement.googleapis.com/v1/accounts";

/** A readable label for the agency page. Never a reason to fail the connection. */
async function gbpLabel(accessToken: string | null): Promise<string | null> {
  if (!accessToken) return null;
  try {
    const res = await fetch(ACCOUNTS_URL, { headers: { Authorization: `Bearer ${accessToken}` } });
    if (!res.ok) return null;
    const json = (await res.json()) as { accounts?: { accountName?: string }[] };
    const names = (json.accounts ?? []).map((a) => a.accountName).filter(Boolean);
    return names.join(", ") || null;
  } catch {
    return null;
  }
}

export async function GET(req: NextRequest) {
  const params = new URL(req.url).searchParams;
  const state = verifyAgencyGoogleState(params.get("state") ?? "");
  if (!state) return new NextResponse("This sign-in link is invalid or has expired", { status: 400 });

  const session = await auth();
  if (!session?.user?.id) return NextResponse.redirect(new URL("/login", req.url));
  if (session.user.id !== state.userId) {
    return new NextResponse("This sign-in was started by someone else", { status: 403 });
  }
  const user = await prisma.user.findUnique({ where: { id: session.user.id }, select: { role: true } });
  if (user?.role !== "ADMIN" && user?.role !== "MANAGER" && user?.role !== "MEMBER") {
    return new NextResponse("Only admins and managers can connect agency accounts", { status: 403 });
  }

  const back = (result: string) => NextResponse.redirect(new URL(`/admin/agencies/${state.agencyId}?google=${result}`, req.url));

  const agency = await prisma.agency.findUnique({ where: { id: state.agencyId }, select: { kind: true } });
  if (agency?.kind !== "WHITE_LABEL") return back("error");

  const code = params.get("code");
  if (!code) return back("error");

  try {
    const { refreshToken, accessToken } = await exchangeAgencyGoogleCode(state.service, code);
    if (state.service === "GOOGLE_ADS") {
      const managerCustomerId = state.managerCustomerId ?? "";
      if (!managerCustomerId) return back("error");
      await saveConnection(
        state.agencyId,
        "GOOGLE_ADS",
        { refreshToken, managerCustomerId },
        `Manager account ${managerCustomerId}`,
      );
    } else {
      await saveConnection(state.agencyId, "GOOGLE_GBP", { refreshToken }, await gbpLabel(accessToken));
      await pushAgencyGbpIds(state.agencyId).catch(() => {});
    }
  } catch (err) {
    console.error("[agency-google] connect failed:", err instanceof Error ? err.message : "error");
    return back("error");
  }
  clearAgencyGoogleCache();
  return back("connected");
}
