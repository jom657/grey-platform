// Whether GBP work has a login. There is no server-setting GBP login (Task B0):
// client work resolves per client (src/lib/platform/client-login.ts), team-wide
// work its agency's own GOOGLE_GBP connection, else the platform grey account.
// Magnet is an agency like any other, so one agency's login health never
// decides another agency's work.
import { HOUSE_AGENCY_ID } from "@/lib/agencies/constants";
import { googleClientFor } from "@/lib/agencies/google-oauth";
import { hasWorkingGoogle } from "@/lib/agencies/sign-in-links";
import { checkClientLogin } from "@/lib/platform/client-login";
import { ownerOfExternalId } from "@/lib/platform/data-source-ids";

export class GbpOauthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GbpOauthError";
  }
}

/** Whose GBP login: an agency, a client, or a location (the client listing it in ClientDataSourceId). */
export type GbpScope = { agencyId: string } | { clientAccountId: string } | { locationName: string };

/**
 * True when this scope has a working GBP login. A client (or a location's
 * client) runs the per-client resolver's walk (its own → its agency's → grey,
 * BROKEN stops, `tool:gbp` checked); an agency checks its own login or grey; a
 * location on no client is team work on the house agency. Callers must say
 * whose work it is: there is no default.
 */
export async function isGbpConfigured(scope: GbpScope): Promise<boolean> {
  if (!isGbpSetUp()) return false;
  let clientAccountId: string | null = null;
  let agencyId: string | null = null;
  if ("clientAccountId" in scope) clientAccountId = scope.clientAccountId;
  else if ("agencyId" in scope) agencyId = scope.agencyId;
  else {
    const owner = await ownerOfExternalId("GOOGLE_GBP", scope.locationName);
    if (owner) clientAccountId = owner.clientAccountId;
    else agencyId = HOUSE_AGENCY_ID;
  }
  if (clientAccountId) return (await checkClientLogin(clientAccountId, "GOOGLE_GBP")).ok;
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
