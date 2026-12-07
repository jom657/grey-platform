// Someone opened a sign-in link and pressed the button: send them to Google on
// the platform OAuth client. No platform login; the link itself is the
// permission, and the OAuth state names the link so the callback checks it again.
// An agency link signs in the agency's login (or its reporting login); a per-client
// link the client's own.
import { NextResponse, type NextRequest } from "next/server";
import { appUrl } from "@/lib/app-url";
import {
  buildAgencyGoogleAuthUrl,
  buildClientGoogleAuthUrl,
  buildReportingLoginAuthUrl,
  signAgencyGoogleState,
  signClientGoogleState,
  signReportingLoginState,
} from "@/lib/agencies/google-oauth";
import {
  LINK_USER_PREFIX,
  REPORTING_LINK_SERVICE,
  findOpenSignInLink,
  hasWorkingClientConnection,
  hasWorkingConnection,
} from "@/lib/agencies/sign-in-links";
import { platformGoogleClient } from "@/lib/platform/google";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const token = new URL(req.url).searchParams.get("t") ?? "";
  const done = (r: string) => NextResponse.redirect(appUrl(`/connect/google/done?r=${r}`));

  const link = await findOpenSignInLink(token);
  if (!link) return done("expired");

  if (link.kind === "client") {
    if (await hasWorkingClientConnection(link.clientAccountId, link.service)) return done("already");
    if (!platformGoogleClient()) return done("error");
    const state = signClientGoogleState({ clientAccountId: link.clientAccountId, service: link.service, linkId: link.id });
    return NextResponse.redirect(buildClientGoogleAuthUrl(link.service, state));
  }

  // The reporting login (GA, Search Console): adds a login, so there's no "already" check.
  if (link.service === REPORTING_LINK_SERVICE) {
    if (!platformGoogleClient()) return done("error");
    const state = signReportingLoginState({ agencyId: link.agencyId, userId: `${LINK_USER_PREFIX}${link.id}`, host: "link" });
    return NextResponse.redirect(buildReportingLoginAuthUrl(state));
  }

  if (await hasWorkingConnection(link.agencyId, link.service)) return done("already");
  if (!platformGoogleClient()) return done("error");

  const state = signAgencyGoogleState({
    agencyId: link.agencyId,
    service: link.service,
    userId: `${LINK_USER_PREFIX}${link.id}`,
    ...(link.service === "GOOGLE_ADS" && link.managerCustomerId ? { managerCustomerId: link.managerCustomerId } : {}),
  });
  return NextResponse.redirect(buildAgencyGoogleAuthUrl(link.service, state));
}
