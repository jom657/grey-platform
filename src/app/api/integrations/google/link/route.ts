// An agency opened a sign-in link and pressed the button: send it to Google.
// No MagnetOS login; the link itself is the permission, and the OAuth state
// names the link so the callback checks it again.
import { NextResponse, type NextRequest } from "next/server";
import { appUrl } from "@/lib/app-url";
import { buildAgencyGoogleAuthUrl, googleClientFor, signAgencyGoogleState } from "@/lib/agencies/google-oauth";
import { LINK_USER_PREFIX, findOpenSignInLink, hasWorkingConnection } from "@/lib/agencies/sign-in-links";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const token = new URL(req.url).searchParams.get("t") ?? "";
  const done = (r: string) => NextResponse.redirect(appUrl(`/connect/google/done?r=${r}`));

  const link = await findOpenSignInLink(token);
  if (!link) return done("expired");
  if (await hasWorkingConnection(link.agencyId, link.service)) return done("already");
  if (!googleClientFor(link.service)) return done("error");

  const state = signAgencyGoogleState({
    agencyId: link.agencyId,
    service: link.service,
    userId: `${LINK_USER_PREFIX}${link.id}`,
    ...(link.service === "GOOGLE_ADS" && link.managerCustomerId ? { managerCustomerId: link.managerCustomerId } : {}),
  });
  return NextResponse.redirect(buildAgencyGoogleAuthUrl(link.service, state));
}
