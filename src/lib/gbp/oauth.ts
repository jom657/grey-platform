// Whether GBP work has a login. There is no server-setting GBP login (Task B0):
// every call resolves its agency's own GOOGLE_GBP connection, else the platform
// grey account (src/lib/agencies/google.ts). Magnet is an agency like any other.
import { HOUSE_AGENCY_ID } from "@/lib/agencies/constants";
import { googleClientFor } from "@/lib/agencies/google-oauth";
import { hasWorkingGoogle } from "@/lib/agencies/sign-in-links";

export class GbpOauthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GbpOauthError";
  }
}

/**
 * True when this agency's GBP work has a working login (own CONNECTED, or grey
 * with no own row). Defaults to the house agency, whose clients the team-wide GBP
 * pages list; each call still resolves the location's own agency.
 */
export async function isGbpConfigured(agencyId: string = HOUSE_AGENCY_ID): Promise<boolean> {
  return !!googleClientFor("GOOGLE_GBP") && (await hasWorkingGoogle(agencyId, "GOOGLE_GBP"));
}
