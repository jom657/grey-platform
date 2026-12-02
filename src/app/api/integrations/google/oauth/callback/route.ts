// Google sends the agency's sign-in back here. The signed state says which agency
// and service, and who started it; the token is only saved for that person.
import { NextResponse, type NextRequest } from "next/server";
import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { appUrl } from "@/lib/app-url";
import { saveConnection } from "@/lib/agencies/connections";
import { clearAgencyGoogleCache } from "@/lib/agencies/google";
import {
  agencyMayConnect,
  exchangeAgencyGoogleCode,
  verifyAgencyGoogleState,
  type AgencyGoogleService,
} from "@/lib/agencies/google-oauth";
import { pushAgencyGbpIds } from "@/lib/clients/sync-magnet";
import {
  LINK_USER_PREFIX,
  claimSignInLink,
  findOpenSignInLinkById,
  hasWorkingConnection,
} from "@/lib/agencies/sign-in-links";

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

/** Saves the token, then refreshes what depends on it. */
async function store(
  state: { agencyId: string; service: AgencyGoogleService; managerCustomerId?: string },
  refreshToken: string,
  accessToken: string | null,
  email: string | null,
): Promise<boolean> {
  if (state.service === "GOOGLE_GMAIL" || state.service === "GOOGLE_DRIVE") {
    // The sender needs the address it sends as; no address, nothing saved.
    if (!email) return false;
    await saveConnection(state.agencyId, state.service, { refreshToken, accountEmail: email }, email);
  } else if (state.service === "GOOGLE_ADS") {
    const managerCustomerId = state.managerCustomerId ?? "";
    if (!managerCustomerId) return false;
    await saveConnection(state.agencyId, "GOOGLE_ADS", { refreshToken, managerCustomerId }, `Manager account ${managerCustomerId}`);
  } else {
    await saveConnection(state.agencyId, "GOOGLE_GBP", { refreshToken }, await gbpLabel(accessToken));
    await pushAgencyGbpIds(state.agencyId).catch(() => {});
  }
  clearAgencyGoogleCache();
  return true;
}

/** The agency signed in through a link the team sent: no MagnetOS session. */
async function fromLink(
  req: NextRequest,
  linkId: string,
  state: { agencyId: string; service: AgencyGoogleService; managerCustomerId?: string },
  code: string | null,
) {
  const done = (r: string) => NextResponse.redirect(appUrl(`/connect/google/done?r=${r}`));
  const link = await findOpenSignInLinkById(linkId);
  if (!link || link.agencyId !== state.agencyId || link.service !== state.service) return done("expired");
  if (await hasWorkingConnection(link.agencyId, link.service)) return done("already");
  if (!code) return done("error");
  try {
    const { refreshToken, accessToken, email } = await exchangeAgencyGoogleCode(state.service, code);
    // Claimed before saving, so two tabs racing on one link save at most once.
    if (!(await claimSignInLink(link.id))) return done("expired");
    const mcid = link.managerCustomerId ?? undefined;
    if (!(await store({ ...state, managerCustomerId: mcid }, refreshToken, accessToken, email))) return done("error");
  } catch (err) {
    console.error("[agency-google] link connect failed:", err instanceof Error ? err.message : "error");
    return done("error");
  }
  return done("connected");
}

export async function GET(req: NextRequest) {
  const params = new URL(req.url).searchParams;
  const state = verifyAgencyGoogleState(params.get("state") ?? "");
  if (!state) return new NextResponse("This sign-in link is invalid or has expired", { status: 400 });

  if (state.userId.startsWith(LINK_USER_PREFIX)) {
    return fromLink(req, state.userId.slice(LINK_USER_PREFIX.length), state, params.get("code"));
  }

  const session = await auth();
  if (!session?.user?.id) return NextResponse.redirect(new URL("/login", req.url));
  if (session.user.id !== state.userId) {
    return new NextResponse("This sign-in was started by someone else", { status: 403 });
  }
  const user = await prisma.user.findUnique({ where: { id: session.user.id }, select: { role: true } });
  if (user?.role !== "ADMIN" && user?.role !== "MANAGER" && user?.role !== "MEMBER") {
    return new NextResponse("Only admins and managers can connect agency accounts", { status: 403 });
  }

  const back = (result: string) => NextResponse.redirect(appUrl(`/admin/agencies/${state.agencyId}?google=${result}`));

  // Every agency connects its own logins, Magnet included.
  const agency = await prisma.agency.findUnique({ where: { id: state.agencyId }, select: { id: true, kind: true } });
  if (!agency || !agencyMayConnect(agency.kind, state.service)) return back("error");

  const code = params.get("code");
  if (!code) return back("error");

  try {
    const { refreshToken, accessToken, email } = await exchangeAgencyGoogleCode(state.service, code);
    if (!(await store(state, refreshToken, accessToken, email))) return back("error");
  } catch (err) {
    console.error("[agency-google] connect failed:", err instanceof Error ? err.message : "error");
    return back("error");
  }
  return back("connected");
}
