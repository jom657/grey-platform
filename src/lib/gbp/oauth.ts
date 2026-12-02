// Whether GBP work has a login. There is no server-setting GBP login (Task B0):
// every call resolves its agency's own GOOGLE_GBP connection, else the platform
// grey account (src/lib/agencies/google.ts). Magnet is an agency like any other,
// so one agency's login health never decides another agency's work.
import prisma from "@/lib/prisma";
import { HOUSE_AGENCY_ID } from "@/lib/agencies/constants";
import { agencyForGbpLocation } from "@/lib/agencies/google";
import { googleClientFor } from "@/lib/agencies/google-oauth";
import { hasWorkingGoogle } from "@/lib/agencies/sign-in-links";

export class GbpOauthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GbpOauthError";
  }
}

/** Whose GBP login: an agency, a client (its agency), or a location (the agency of the client listing it). */
export type GbpScope = { agencyId: string } | { clientAccountId: string } | { locationName: string };

async function agencyOf(scope: GbpScope): Promise<string | null> {
  if ("agencyId" in scope) return scope.agencyId;
  if ("clientAccountId" in scope) {
    const c = await prisma.clientAccount.findUnique({ where: { id: scope.clientAccountId }, select: { agencyId: true } });
    return c?.agencyId ?? null;
  }
  return (await agencyForGbpLocation(scope.locationName)) ?? HOUSE_AGENCY_ID;
}

/**
 * True when this scope's agency has a working GBP login (own CONNECTED, or grey
 * with no own row). Callers must say whose work it is: there is no default.
 */
export async function isGbpConfigured(scope: GbpScope): Promise<boolean> {
  if (!isGbpSetUp()) return false;
  const agencyId = await agencyOf(scope);
  return !!agencyId && (await hasWorkingGoogle(agencyId, "GOOGLE_GBP"));
}

/**
 * Team-wide pages (all locations, overview, backfill, sync all): GBP sign-in is
 * set up in this environment. Each call still resolves and checks its own
 * agency's login, so no single agency's health gates the page.
 */
export function isGbpSetUp(): boolean {
  return !!googleClientFor("GOOGLE_GBP");
}
