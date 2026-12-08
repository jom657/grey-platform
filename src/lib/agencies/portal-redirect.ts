/**
 * Where /portal sends a visitor who has no portal session. A team session whose
 * agency-scope cookie is stale or unknown goes back to pick an agency; everyone
 * else (agency staff signed out, clients, anonymous) goes to the sign-in page.
 */
export function portalDeniedTarget(hasTeamSession: boolean): string {
  return hasTeamSession ? "/admin/agencies" : "/client-login";
}
