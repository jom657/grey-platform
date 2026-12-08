// The team-only extras on the agency's portal pages (design 2026-12-08-team-uses-agency-portal):
// the agency's Health items, its setup checklist, the client email notice, the client board and
// the reporting logins. These read platform tables directly (prisma), so they MUST stay
// team-gated: call them only after portalAuth() returned `viewer: "team"`, never for an agency
// viewer (portal code otherwise reaches the database only through tenantDb).
import prisma from "@/lib/prisma";
import { getAgencyDetail } from "@/actions/agencies";
import { safeClientEmailState } from "@/lib/agencies/client-email-notice";
import { getAgencyBoard } from "@/lib/agency-workspace/board";
import { agencySetupSteps, type SetupInput } from "@/lib/agency-workspace/setup-steps";
import { ensureFreshIssues } from "@/lib/platform-health/reconcile";
import { readHealth } from "@/lib/platform-health/read";
import { reconcileAfterFix } from "@/lib/platform-health/after-fix";
import { teamGbpPicks, type GbpPick } from "@/lib/map-grids/gbp-picks";

export type TeamRole = "ADMIN" | "MANAGER" | "MEMBER";

/** The agency's reporting logins. Never the secrets: id, address and status only. Team callers only. */
export function loadTeamReportingLogins(agencyId: string) {
  return prisma.agencyGoogleLogin.findMany({
    where: { agencyId },
    select: { id: true, accountEmail: true, status: true },
    orderBy: { createdAt: "asc" },
  });
}

/**
 * The map grid set-up form's Business Profile picker for a team viewer: the client's linked
 * locations with place ids (unscoped prisma read plus a Google call). Team callers only, and only
 * after the page has checked the client belongs to the portal's agency (getPortalClient).
 */
export function loadTeamGbpPicks(clientAccountId: string): Promise<GbpPick[]> {
  return teamGbpPicks(clientAccountId);
}

/** The agency (logins, brand, features) and its reporting logins, for Accounts and Settings. Team callers only. */
export async function loadTeamAgency(agencyId: string) {
  const [agency, reportingLogins] = await Promise.all([getAgencyDetail(agencyId), loadTeamReportingLogins(agencyId)]);
  return agency ? { agency, reportingLogins } : null;
}

/**
 * The top of the Clients page and its Board tab for a team viewer (what the team's agency page
 * showed). Loading it also starts the 7-day client email notice the first time the agency has a
 * sender and a reply-to email, and re-checks the agency's client email Health row. Team callers only.
 */
export async function loadTeamClientsExtras(agencyId: string, role: TeamRole) {
  const clientEmail = await safeClientEmailState(agencyId);
  await reconcileAfterFix([`sender:${agencyId}`]);
  await ensureFreshIssues();
  const [agency, health, board, reportingLogins] = await Promise.all([
    getAgencyDetail(agencyId),
    readHealth({ agencyId, role }),
    getAgencyBoard(agencyId),
    loadTeamReportingLogins(agencyId),
  ]);
  const gbpConnection = agency?.connections.find((c) => c.service === "GOOGLE_GBP");
  const gbp: SetupInput["gbp"] = gbpConnection
    ? gbpConnection.status === "BROKEN" || gbpConnection.reconnectNeeded
      ? "broken"
      : "connected"
    : agency?.onPlatform.includes("GOOGLE_GBP")
      ? "platform"
      : "off";
  // A MEMBER is read-only: Accounts is a 404 for them, so the checklist has no button to it.
  const steps = agencySetupSteps({ agencyId, reportingLogins, gbp, rows: board.rows, canWrite: role !== "MEMBER" });
  return { clientEmail, health, board, steps };
}
