import { NextResponse } from "next/server";
import { baseAuth } from "@/lib/auth";
import { agencyRouteDecision, portalTeamDecision } from "@/lib/platform/agency-routes";
import { AGENCY_SCOPE_COOKIE } from "@/lib/agencies/constants";
import { clientRouteDecision } from "@/lib/platform/client-routes";
import { hiddenModuleDecision } from "@/lib/platform/modules";
import { CLIENT_SURFACE_HEADER, isClientSurfacePath } from "@/lib/platform/client-surface";

// Hard fence for agency staff (spec §6.4): an AGENCY session reaches only the
// portal, the intake form, sign-in and static assets. Other pages redirect to
// /portal and other API routes answer 403. Every other session passes through
// untouched (pages and actions do their own checks, as before).
const guard = baseAuth((req) => {
  // Hidden modules answer 404 for everyone, ADMIN included (src/lib/platform/modules.ts).
  const pathname = req.nextUrl.pathname;
  if (hiddenModuleDecision(pathname) === "notfound") {
    if (pathname.startsWith("/api/")) return NextResponse.json({ error: "Not found" }, { status: 404 });
    return NextResponse.rewrite(new URL("/_not-found", req.nextUrl), { status: 404 });
  }
  if (req.auth?.user?.role === "CLIENT") {
    // End clients are view-only: every page but their report and sign-in goes to /my-report.
    if (clientRouteDecision(pathname) === "redirect") return NextResponse.redirect(new URL("/my-report", req.nextUrl));
    return;
  }
  if (req.auth?.user?.role !== "AGENCY") {
    // The portal is for agency staff, plus the team working inside the agency
    // picked in the sidebar switcher. Nothing else is opened.
    const user = req.auth?.user ? { role: req.auth.user.role } : null;
    const team = portalTeamDecision(pathname, user, req.cookies.get(AGENCY_SCOPE_COOKIE)?.value);
    if (team === "pick") return NextResponse.redirect(new URL("/admin/agencies", req.nextUrl));
    if (team === "signin") return NextResponse.redirect(new URL("/client-login", req.nextUrl));
    return;
  }
  const decision = agencyRouteDecision(req.nextUrl.pathname);
  if (decision === "redirect") return NextResponse.redirect(new URL("/portal", req.nextUrl));
  if (decision === "forbid") return NextResponse.json({ error: "Forbidden" }, { status: 403 });
});

// Client surfaces (/r/<token>, /access/<token>, /join/<token>, /client-login, /my-report): never cached by a shared proxy or the
// browser, never indexed, and rendered without the platform brand. Applied on every response for
// the path, whoever is signed in.
export default ((...args: Parameters<typeof guard>) => {
  const res = (guard as (...a: unknown[]) => unknown)(...args);
  const req = args[0] as { nextUrl: { pathname: string }; headers: Headers };
  if (!isClientSurfacePath(req.nextUrl.pathname)) return res;
  const harden = (r: unknown) => {
    const out = withClientSurfaceMark(req.headers, r as Response | undefined | null);
    out.headers.set("Cache-Control", "private, no-store");
    out.headers.set("X-Robots-Tag", "noindex, nofollow");
    return out;
  };
  // baseAuth answers a promise at runtime; the handler is called directly in unit tests.
  return res instanceof Promise ? res.then(harden) : harden(res);
}) as typeof guard;

/**
 * Mark the request as a client surface (src/lib/platform/client-surface.ts). next-auth hands back a
 * plain pass-through response (`NextResponse.next()` copied into a Response, with its session
 * cookies), never null, so the override is applied by rebuilding that pass-through and copying its
 * headers over, set-cookie included. A redirect, rewrite or error answer is kept as it is.
 */
function withClientSurfaceMark(requestHeaders: Headers, r: Response | undefined | null): Response {
  const forwarded = new Headers(requestHeaders);
  forwarded.set(CLIENT_SURFACE_HEADER, "1");
  const passThrough = !r || (r.status === 200 && !r.headers.get("location") && !r.headers.get("x-middleware-rewrite"));
  if (!passThrough) return r;
  const out = NextResponse.next({ request: { headers: forwarded } });
  if (r) {
    r.headers.forEach((value, key) => {
      if (key === "set-cookie" || key.startsWith("x-middleware-")) return;
      out.headers.set(key, value);
    });
    for (const cookie of r.headers.getSetCookie()) out.headers.append("set-cookie", cookie);
  }
  return out;
}

// The team MCP upload links (/api/team-mcp/upload/<token>) skip the proxy: it would buffer the request
// body (large recordings). That route takes no session and authorizes by its signed token alone.
export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|api/team-mcp/upload/).*)"],
};
