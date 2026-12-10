// The team's old agency pages (/admin/agencies/[agencyId], /clients/[clientId],
// /clients/[clientId]/report, /add-clients) are redirects into that agency's own portal
// (design 2026-12-08-team-uses-agency-portal, "What goes away"): the route handler sets
// the switcher cookie to the agency and sends the team member to the matching portal page,
// so every old link (Health rows, emails, OAuth returns) keeps working.
import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { appUrl } from "@/lib/app-url";
import { AGENCY_SCOPE_COOKIE } from "./constants";

const TEAM_ROLES: readonly string[] = ["ADMIN", "MANAGER", "MEMBER"];

/** The agency-scope cookie's options: shared by the switcher (setAgencyScope) and openAgency. */
export function agencyScopeCookieOptions() {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 60 * 60 * 24 * 365,
  };
}

function withQuery(path: string, search: URLSearchParams): string {
  const qs = search.toString();
  return qs ? `${path}?${qs}` : path;
}

/**
 * The portal page for an old team agency path. Every query key is kept except the ones
 * translated on the agency page: `view=accounts` / `view=settings` become /portal/accounts
 * and /portal/settings; a Google / Meta sign-in result (`google=` / `meta=`, no view) opens
 * /portal/accounts, where its banner shows; a board filter (`tab=`, no view or the old
 * clients/board view) opens /portal?view=board; `view=clients` alone is dropped. On a client
 * page `agents` is kept only as `agents=1` (it opens the AI agents sheet). Anything
 * unrecognised goes to the portal home.
 */
export function portalPathFor(oldPath: string, search: URLSearchParams): string {
  const parts = oldPath.replace(/\/+$/, "").split("/").filter(Boolean);
  // ["admin", "agencies", agencyId, ...rest]
  if (parts[0] !== "admin" || parts[1] !== "agencies" || !parts[2]) return "/portal";
  const rest = parts.slice(3);
  const params = new URLSearchParams(search);

  if (rest.length === 0) {
    const view = params.get("view");
    if (view === "accounts" || view === "settings") {
      params.delete("view");
      return withQuery(`/portal/${view}`, params);
    }
    // An agency-level Google / Meta sign-in result: its banner lives on Accounts.
    if (!view && (params.has("google") || params.has("meta"))) return withQuery("/portal/accounts", params);
    // The old page's default view was the client board; its ?tab= filters belong to the Board.
    if (params.has("tab") && (!view || view === "clients" || view === "board")) {
      params.delete("view");
      const tab = params.get("tab") ?? "";
      params.delete("tab");
      const others = params.toString();
      return `/portal?view=board&tab=${encodeURIComponent(tab)}${others ? `&${others}` : ""}`;
    }
    if (view === "clients") params.delete("view");
    return withQuery("/portal", params);
  }
  if (rest.length === 1 && rest[0] === "add-clients") return withQuery("/portal/add-clients", params);
  if (rest[0] === "clients" && rest[1] && (rest.length === 2 || (rest.length === 3 && rest[2] === "report"))) {
    let clientId = rest[1];
    try {
      clientId = encodeURIComponent(decodeURIComponent(clientId));
    } catch {
      clientId = encodeURIComponent(clientId);
    }
    // `agents` opens the AI agents sheet on the client page: only the exact value "1" is carried.
    const agents = params.getAll("agents");
    params.delete("agents");
    if (rest.length === 2 && agents.length === 1 && agents[0] === "1") params.set("agents", "1");
    return withQuery(`/portal/clients/${clientId}${rest.length === 3 ? "/report" : ""}`, params);
  }
  return "/portal";
}

/**
 * A prefetch, not a click: Next's <Link> prefetch (`next-router-prefetch` /
 * `next-router-segment-prefetch`) or a browser speculative load (`sec-purpose` / `purpose`
 * containing "prefetch"). openAgency still answers with the redirect but must not change the
 * team member's agency for it.
 */
export function isPrefetchRequest(req: Request): boolean {
  const h = req.headers;
  if (h.has("next-router-prefetch") || h.has("next-router-segment-prefetch")) return true;
  const purpose = `${h.get("sec-purpose") ?? ""} ${h.get("purpose") ?? ""}`.toLowerCase();
  return purpose.includes("prefetch");
}

/** An active team user: auth() plus the database role, re-read (it must still match the token). */
export async function isActiveTeamUser(): Promise<boolean> {
  const session = await auth();
  const userId = session?.user?.id;
  const role = session?.user?.role;
  const user =
    userId && role && TEAM_ROLES.includes(role)
      ? await prisma.user.findUnique({ where: { id: userId }, select: { role: true, isActive: true } })
      : null;
  return !!user && user.isActive && user.role === role;
}

/** Where a request without an active team session goes. */
export function toLogin(): Response {
  return NextResponse.redirect(appUrl("/login"), 307);
}

/**
 * An active team user (auth() + the database role, re-read) gets the agency-scope cookie
 * for `agencyId` and a redirect to `portalPath`; anyone else goes to /login (AGENCY and
 * CLIENT users never reach /admin: the proxy fences them, and auth() is null for them).
 * An unknown agency is a 404. A prefetch gets the same redirect without the cookie, so an
 * in-view link never switches the agency by itself. A MEMBER lands on Accounts and Settings
 * like anyone (they render read-only for a MEMBER).
 */
export async function openAgency(req: Request, agencyId: string, portalPath: string): Promise<Response> {
  if (!(await isActiveTeamUser())) return toLogin();

  const agency = await prisma.agency.findUnique({ where: { id: agencyId }, select: { id: true } });
  if (!agency) return new NextResponse("Agency not found", { status: 404 });

  const res = NextResponse.redirect(appUrl(portalPath), 307);
  if (!isPrefetchRequest(req)) res.cookies.set(AGENCY_SCOPE_COOKIE, agency.id, agencyScopeCookieOptions());
  return res;
}
