// Where a signed-in AGENCY user may go (spec §6.4 "hard fence"). Used by
// src/proxy.ts for every request from an agency session.
//   allow    → the portal, the public intake form, sign-in, Next.js assets, static files
//   redirect → any other page goes to /portal
//   forbid   → any other API route answers 403

const STATIC_FILE = /\.(?:png|jpe?g|gif|svg|ico|webp|avif|css|js|map|txt|woff2?|ttf)$/i;

function under(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

// The agency's own Google and Facebook connects (exact paths). Each route takes the
// agency from the session (src/lib/agencies/connect-actor.ts) and each callback
// re-checks the session against the signed state.
const AGENCY_CONNECT_ROUTES = new Set([
  "/api/integrations/google/connect",
  "/api/integrations/google/oauth/callback",
  "/api/integrations/meta/agency/connect",
  "/api/integrations/meta/oauth/callback",
]);

export function agencyRouteDecision(pathname: string): "allow" | "redirect" | "forbid" {
  if (under(pathname, "/portal") || under(pathname, "/start")) return "allow";
  // Public, secret client report links (/r/<token>) open for everyone, agency staff included.
  if (pathname.startsWith("/r/")) return "allow";
  // So are the client's access page links (/access/<token>).
  if (pathname.startsWith("/access/")) return "allow";
  // And agency invite links (/join/<token>): Join signs in as the invited person.
  if (pathname.startsWith("/join/")) return "allow";
  // The user guide (static files in public/guide): open to anyone with the link.
  if (under(pathname, "/guide")) return "allow";
  if (under(pathname, "/api/auth")) return "allow";
  if (AGENCY_CONNECT_ROUTES.has(pathname)) return "allow";
  // The portal's agent chat routes (event stream, file downloads). Each one takes the agency from
  // portalAuth() and reads only through tenantDb, so another agency's ids 404.
  if (under(pathname, "/api/agency-agents")) return "allow";
  if (pathname === "/login" || pathname === "/client-login") return "allow";
  if (under(pathname, "/_next")) return "allow";
  if (under(pathname, "/api")) return "forbid";
  // Static files at the site root only (/favicon-32.png), never a dotted page path.
  if (STATIC_FILE.test(pathname) && pathname.lastIndexOf("/") === 0) return "allow";
  return "redirect";
}

const TEAM_ROLES = new Set(["ADMIN", "MANAGER", "MEMBER"]);

/**
 * Non-agency sessions on the portal. Outside /portal: "none" (this opens no
 * other route). On /portal: a team role (ADMIN / MANAGER / MEMBER) passes when
 * an agency is picked in the sidebar switcher (the scope cookie is set) and is
 * sent to pick one ("pick") when not; everyone else goes to sign-in. Runs at the
 * edge on the JWT role alone; pages re-check through portalAuth().
 */
export function portalTeamDecision(
  pathname: string,
  user: { role?: string | null } | null | undefined,
  scopeCookie: string | null | undefined,
): "none" | "pass" | "pick" | "signin" {
  if (!under(pathname, "/portal")) return "none";
  if (!user?.role || !TEAM_ROLES.has(user.role)) return "signin";
  return scopeCookie ? "pass" : "pick";
}
