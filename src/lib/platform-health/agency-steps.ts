// The agency's own setup on the Health page (Setup to finish, 2026-12-11): five
// steps, each done only when it runs on the agency's OWN login, connected and
// working. Running on the platform (grey) account is not done; it shows as
// "Platform account". Ads isn't counted. A fixed number of queries for every
// agency at once (no per-agency queries on page load).
import prisma from "@/lib/prisma";
import { connectionNeedsReconnect } from "@/lib/agencies/grey-services";
import { isPlatformGrant } from "@/lib/agencies/google-oauth";
import { agencyStepState, type AgencyStep, type OwnLogin } from "./view";

const AGENCY_CONN = "login:AgencyConnection:";
const STEP_SERVICES = ["GOOGLE_GBP", "GOOGLE_GMAIL", "GOOGLE_DRIVE"] as const;

/** Each agency's five setup steps, by agency id. Six queries whatever the number of agencies. */
export async function agencySetupSteps(scope: { agencyId: string | null }): Promise<Map<string, AgencyStep[]>> {
  const one = scope.agencyId;
  const [agencies, conns, logins, owners, grey, issues] = await Promise.all([
    prisma.agency.findMany({ where: one ? { id: one } : {}, select: { id: true, replyToEmail: true } }),
    prisma.agencyConnection.findMany({
      where: { service: { in: [...STEP_SERVICES] }, ...(one ? { agencyId: one } : {}) },
      select: { id: true, agencyId: true, service: true, status: true, oauthClientId: true },
    }),
    prisma.agencyGoogleLogin.findMany({
      where: one ? { agencyId: one } : {},
      select: { agencyId: true, status: true, oauthClientId: true },
    }),
    prisma.user.findMany({ where: { agencyRole: "OWNER", agencyId: one ?? { not: null } }, select: { agencyId: true } }),
    prisma.platformConnection.findUnique({ where: { service: "GOOGLE" }, select: { status: true } }),
    // An own login with an open LOGIN_BROKEN problem is broken, as on the Broken panel.
    prisma.platformIssue.findMany({
      where: { resolvedAt: null, subjectKey: { startsWith: AGENCY_CONN }, ...(one ? { agencyId: one } : {}) },
      select: { subjectKey: true },
    }),
  ]);
  const brokenIds = new Set(issues.map((i) => i.subjectKey.slice(AGENCY_CONN.length)));
  const greyOk = grey?.status === "CONNECTED";
  const hasOwner = new Set(owners.map((o) => o.agencyId));

  const own = new Map<string, OwnLogin>();
  for (const c of conns) {
    const broken = c.status === "BROKEN" || connectionNeedsReconnect(c.service, c.status, c.oauthClientId) || brokenIds.has(c.id);
    own.set(`${c.agencyId}:${c.service}`, broken ? "BROKEN" : "OK");
  }
  // Reporting logins: any working one is enough; some but none working is broken.
  for (const l of logins) {
    const key = `${l.agencyId}:REPORTING`;
    const ok = l.status === "CONNECTED" && isPlatformGrant(l.oauthClientId);
    if (ok) own.set(key, "OK");
    else if (!own.has(key)) own.set(key, "BROKEN");
  }

  return new Map(
    agencies.map((a) => [
      a.id,
      agencyStepState({
        gbp: own.get(`${a.id}:GOOGLE_GBP`) ?? null,
        reporting: own.get(`${a.id}:REPORTING`) ?? null,
        gmail: own.get(`${a.id}:GOOGLE_GMAIL`) ?? null,
        drive: own.get(`${a.id}:GOOGLE_DRIVE`) ?? null,
        replyTo: !!a.replyToEmail?.trim(),
        owner: hasOwner.has(a.id),
        greyOk,
      }),
    ]),
  );
}
