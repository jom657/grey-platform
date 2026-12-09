// Who is starting (or finishing) an agency's own Google or Facebook connect, and
// for which agency. Shared by the connect routes and their callbacks.
//
// - An agency user: always their own agency (agencyAuth()); a query-string
//   agencyId is ignored.
// - A team viewer in the portal (`host=portal`): the agency picked in the
//   switcher (portalAuth()), only with write rights (ADMIN / MANAGER); a MEMBER
//   is refused. The query's agencyId is ignored here too.
// - The team's agency page (no host, or `host=admin`): today's rules, a team
//   role (ADMIN / MANAGER / MEMBER) and the agencyId from the query.
import { agencyAuth, auth, portalAuth } from "@/lib/auth";
import prisma from "@/lib/prisma";

export type ConnectHost = "portal" | "admin";

export type ConnectActor =
  | { kind: "agency"; userId: string; agencyId: string; host: "portal" }
  | { kind: "team"; userId: string; agencyId: string; host: ConnectHost };

const TEAM_ROLES: readonly string[] = ["ADMIN", "MANAGER", "MEMBER"];

/** Where results go back to: the portal's accounts tab, or the team's agency page. */
export function connectReturnPath(host: ConnectHost | undefined, agencyId: string, param: string, result: string): string {
  return host === "portal"
    ? `/portal/settings?tab=accounts&${param}=${result}`
    : `/admin/agencies/${agencyId}?${param}=${result}`;
}

export async function resolveConnectActor(req: Request): Promise<ConnectActor | null> {
  // An agency session wins over everything the request says.
  const me = await agencyAuth();
  if (me) return { kind: "agency", userId: me.userId, agencyId: me.agencyId, host: "portal" };

  const params = new URL(req.url).searchParams;
  if (params.get("host") === "portal") {
    const portal = await portalAuth();
    if (!portal || portal.viewer !== "team" || !portal.canWrite) return null;
    return { kind: "team", userId: portal.userId, agencyId: portal.agencyId, host: "portal" };
  }

  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) return null;
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { role: true } });
  if (!user || !TEAM_ROLES.includes(user.role)) return null;
  // The route checks the agency exists ("" = not found).
  return { kind: "team", userId, agencyId: params.get("agencyId") ?? "", host: "admin" };
}

/**
 * The callback check for a state started from the portal: the signed-in portal
 * viewer (an agency user, or a team viewer with write rights) must be the user
 * who started it, working in the same agency. A team viewer who switched agency
 * meanwhile is refused.
 */
export async function portalSessionMatches(state: { userId: string; agencyId: string }): Promise<boolean> {
  const me = await portalAuth();
  return !!me && me.canWrite && me.userId === state.userId && me.agencyId === state.agencyId;
}
