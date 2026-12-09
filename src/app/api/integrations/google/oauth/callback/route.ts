// Google sends every Google sign-in back here (platform OAuth client). The signed
// state says which agency or client and service, and who started it (a team
// member, or a sign-in link); the grant is saved only for that, together with the
// OAuth client it was made on (the B4 reconnect flag reads it).
import { NextResponse, type NextRequest } from "next/server";
import { agencyAuth, auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { appUrl } from "@/lib/app-url";
import { saveConnection } from "@/lib/agencies/connections";
import { clearAgencyGoogleCache } from "@/lib/agencies/google";
import { saveAgencyMailbox } from "@/lib/agencies/mailbox";
import {
  REPORTING_SCOPES,
  agencyMayConnect,
  agencyScopesFor,
  clientScopesFor,
  exchangeAgencyGoogleCode,
  exchangeClientGoogleCode,
  exchangeGoogleCode,
  missingScopes,
  verifyAgencyGoogleState,
  verifyClientGoogleState,
  verifyReportingLoginState,
  type ReportingLoginState,
  type AgencyGoogleService,
  type ClientGoogleState,
} from "@/lib/agencies/google-oauth";
import { pushAgencyGbpIds } from "@/lib/clients/sync-magnet";
import {
  LINK_USER_PREFIX,
  REPORTING_LINK_SERVICE,
  claimSignInLink,
  findOpenSignInLinkById,
  hasWorkingClientConnection,
  hasWorkingConnection,
  saveClientGrant,
} from "@/lib/agencies/sign-in-links";
import { teamMayConnectReportingLogin } from "@/lib/agency-workspace/team-access";
import { connectReturnPath, portalSessionMatches } from "@/lib/agencies/connect-actor";
import { saveReportingLogin } from "@/lib/agency-workspace/reporting-logins";
import { dropClientLoginToken } from "@/lib/platform/client-login";
import { agencyFixSelectors, clientFixSelectors, reconcileAfterFix } from "@/lib/platform-health/after-fix";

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

/** Saves the token (with the OAuth client it was made on), then refreshes what depends on it. */
async function store(
  state: { agencyId: string; service: AgencyGoogleService; managerCustomerId?: string },
  refreshToken: string,
  accessToken: string | null,
  email: string | null,
  oauthClientId: string,
): Promise<boolean> {
  if (state.service === "GOOGLE_GMAIL" || state.service === "GOOGLE_DRIVE") {
    // The sender needs the address it sends as; no address, nothing saved.
    if (!email) return false;
    if (state.service === "GOOGLE_GMAIL") {
      // One mailbox per sender (E2 review): never another agency's Gmail or the
      // grey account's. Lock, check and save run in one transaction.
      if (!(await saveAgencyMailbox(state.agencyId, { refreshToken, accountEmail: email }, oauthClientId))) {
        console.warn("[agency-google] Gmail address already used by another agency or the platform account, not saved");
        return false;
      }
    } else {
      await saveConnection(state.agencyId, state.service, { refreshToken, accountEmail: email }, email, oauthClientId);
    }
  } else if (state.service === "GOOGLE_ADS") {
    const managerCustomerId = state.managerCustomerId ?? "";
    if (!managerCustomerId) return false;
    await saveConnection(
      state.agencyId,
      "GOOGLE_ADS",
      { refreshToken, managerCustomerId },
      `Manager account ${managerCustomerId}`,
      oauthClientId,
    );
  } else {
    await saveConnection(state.agencyId, "GOOGLE_GBP", { refreshToken }, await gbpLabel(accessToken), oauthClientId);
    await pushAgencyGbpIds(state.agencyId).catch(() => {});
  }
  clearAgencyGoogleCache();
  // A reconnect is a Fix: its health problems clear now, not at the next reconcile.
  await reconcileAfterFix(agencyFixSelectors(state.agencyId));
  return true;
}

const done = (r: string) => NextResponse.redirect(appUrl(`/connect/google/done?r=${r}`));

/** The agency signed in through a link the team sent: no platform session. */
async function fromLink(
  linkId: string,
  state: { agencyId: string; service: AgencyGoogleService; managerCustomerId?: string },
  code: string | null,
) {
  const link = await findOpenSignInLinkById(linkId);
  if (!link || link.kind !== "agency" || link.agencyId !== state.agencyId || link.service !== state.service) {
    return done("expired");
  }
  if (await hasWorkingConnection(link.agencyId, link.service)) return done("already");
  if (!code) return done("error");
  try {
    const grant = await exchangeAgencyGoogleCode(state.service, code);
    const { refreshToken, accessToken, email, oauthClientId } = grant;
    // A box unticked on Google's screen: nothing saved, the link stays open for another try.
    if (missingScopes(grant, agencyScopesFor(state.service)).length) return done("missing_scope");
    // Claimed before saving, so two tabs racing on one link save at most once.
    if (!(await claimSignInLink(link.id))) return done("expired");
    const mcid = link.managerCustomerId ?? undefined;
    if (!(await store({ ...state, managerCustomerId: mcid }, refreshToken, accessToken, email, oauthClientId))) {
      return done("error");
    }
  } catch (err) {
    console.error("[agency-google] link connect failed:", err instanceof Error ? err.message : "error");
    return done("error");
  }
  return done("connected");
}

/**
 * A client signed in through its per-client link. The state is bound to the
 * link: its id, client and service must all match the stored, still open link,
 * so a state can't write another client's login. The grant goes to
 * ClientConnection (B2's shape) and never replaces a working one.
 */
async function fromClientLink(state: ClientGoogleState, code: string | null) {
  const link = await findOpenSignInLinkById(state.linkId);
  if (
    !link ||
    link.kind !== "client" ||
    link.clientAccountId !== state.clientAccountId ||
    link.service !== state.service
  ) {
    return done("expired");
  }
  if (await hasWorkingClientConnection(link.clientAccountId, link.service)) return done("already");
  if (!code) return done("error");
  try {
    const grant = await exchangeClientGoogleCode(state.service, code);
    // A box unticked on Google's screen (say Analytics): the login would answer 403
    // on every call, so nothing is saved and the link stays open for another try.
    if (missingScopes(grant, clientScopesFor(state.service)).length) return done("missing_scope");
    // Claimed before saving, so two tabs racing on one link save at most once.
    if (!(await claimSignInLink(link.id))) return done("expired");
    if (!(await saveClientGrant(link.clientAccountId, link.service, grant))) return done("already");
    dropClientLoginToken(link.clientAccountId, link.service);
    await reconcileAfterFix(clientFixSelectors(link.clientAccountId));
  } catch (err) {
    console.error("[client-google] link connect failed:", err instanceof Error ? err.message : "error");
    return done("error");
  }
  return done("connected");
}

/**
 * An extra reporting login (spec §5.3). The signed-in user must be the one who
 * started it (agency staff of the state's agency, or a team member); a mismatch
 * saves nothing and the code is never exchanged.
 */
async function fromReportingLogin(state: ReportingLoginState, code: string | null) {
  if (state.host === "link") return fromReportingLink(state, code);
  const back = (result: "ok" | "error" | "missing_scope") =>
    NextResponse.redirect(
      appUrl(
        `${state.host === "portal" ? "/portal/add-clients" : `/admin/agencies/${state.agencyId}/add-clients`}?google=${result}`,
      ),
    );
  let allowed = false;
  if (state.host === "portal") {
    // The agency user who started it, or a team viewer with write rights in the same agency.
    const me = await agencyAuth();
    allowed = me ? me.userId === state.userId && me.agencyId === state.agencyId : await portalSessionMatches(state);
  } else {
    const session = await auth();
    // Active ADMIN or MANAGER only (not MEMBER), the same check as startReportingLogin.
    if (session?.user?.id && session.user.id === state.userId) {
      allowed = await teamMayConnectReportingLogin(session.user.id);
    }
  }
  if (!allowed || !code) return back("error");
  try {
    const grant = await exchangeGoogleCode(code);
    if (missingScopes(grant, REPORTING_SCOPES).length) return back("missing_scope");
    await saveReportingLogin(state.agencyId, grant);
  } catch (err) {
    console.error("[reporting-login] connect failed:", err instanceof Error ? err.message : "error");
    return back("error");
  }
  return back("ok");
}

/**
 * The agency signed in through a reporting sign-in link: no platform session. The
 * state names the link; it must still be open and be this agency's reporting link.
 * Claimed before saving, so two tabs racing on one link save at most once.
 */
async function fromReportingLink(state: ReportingLoginState, code: string | null) {
  const link = await findOpenSignInLinkById(state.userId.slice(LINK_USER_PREFIX.length));
  if (!link || link.kind !== "agency" || link.service !== REPORTING_LINK_SERVICE || link.agencyId !== state.agencyId) {
    return done("expired");
  }
  if (!code) return done("error");
  try {
    const grant = await exchangeGoogleCode(code);
    // A box unticked on Google's screen: nothing saved, the link stays open for another try.
    if (missingScopes(grant, REPORTING_SCOPES).length) return done("missing_scope");
    if (!(await claimSignInLink(link.id))) return done("expired");
    await saveReportingLogin(link.agencyId, grant);
  } catch (err) {
    console.error("[reporting-login] link connect failed:", err instanceof Error ? err.message : "error");
    return done("error");
  }
  return done("connected");
}

export async function GET(req: NextRequest) {
  const params = new URL(req.url).searchParams;
  const rawState = params.get("state") ?? "";

  // Each flow signs its own purpose, so one flow's state never verifies as the other's.
  const clientState = verifyClientGoogleState(rawState);
  if (clientState) return fromClientLink(clientState, params.get("code"));

  const reportingState = verifyReportingLoginState(rawState);
  if (reportingState) return fromReportingLogin(reportingState, params.get("code"));

  const state = verifyAgencyGoogleState(rawState);
  if (!state) return new NextResponse("This sign-in link is invalid or has expired", { status: 400 });

  if (state.userId.startsWith(LINK_USER_PREFIX)) {
    return fromLink(state.userId.slice(LINK_USER_PREFIX.length), state, params.get("code"));
  }

  const back = (result: string) =>
    NextResponse.redirect(appUrl(connectReturnPath(state.host, state.agencyId, "google", result)));

  if (state.host === "portal") {
    // Started in the portal: the signed-in agency user, or a team viewer with
    // write rights, must be the one who started it, in the same agency.
    if (!(await portalSessionMatches(state))) return back("error");
  } else {
    // "admin", or no host (states signed before the portal could connect): the team path.
    const session = await auth();
    if (!session?.user?.id) return NextResponse.redirect(new URL("/login", req.url));
    if (session.user.id !== state.userId) {
      return new NextResponse("This sign-in was started by someone else", { status: 403 });
    }
    const user = await prisma.user.findUnique({ where: { id: session.user.id }, select: { role: true } });
    if (user?.role !== "ADMIN" && user?.role !== "MANAGER" && user?.role !== "MEMBER") {
      return new NextResponse("Only admins and managers can connect agency accounts", { status: 403 });
    }
  }

  // Every agency connects its own logins, Magnet included.
  const agency = await prisma.agency.findUnique({ where: { id: state.agencyId }, select: { id: true, kind: true } });
  if (!agency || !agencyMayConnect(agency.kind, state.service)) return back("error");

  const code = params.get("code");
  if (!code) return back("error");

  try {
    const grant = await exchangeAgencyGoogleCode(state.service, code);
    if (missingScopes(grant, agencyScopesFor(state.service)).length) return back("missing_scope");
    const { refreshToken, accessToken, email, oauthClientId } = grant;
    if (!(await store(state, refreshToken, accessToken, email, oauthClientId))) return back("error");
  } catch (err) {
    console.error("[agency-google] connect failed:", err instanceof Error ? err.message : "error");
    return back("error");
  }
  return back("connected");
}
