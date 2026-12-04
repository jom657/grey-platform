import { NextResponse } from "next/server";
import { baseAuth } from "@/lib/auth";
import { agencyRouteDecision, portalPreviewDecision } from "@/lib/platform/agency-routes";
import { PREVIEW_COOKIE } from "@/lib/agencies/preview-token";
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
  if (req.auth?.user?.role !== "AGENCY") {
    // The portal is for agency staff, plus an ADMIN with a valid "Preview as
    // agency" cookie signed for them (read-only). Nothing else is opened.
    const user = req.auth?.user ? { role: req.auth.user.role, userId: req.auth.user.id } : null;
    const preview = portalPreviewDecision(pathname, user, req.cookies.get(PREVIEW_COOKIE)?.value);
    if (preview === "redirect") return NextResponse.redirect(new URL("/client-login", req.nextUrl));
    return;
  }
  const decision = agencyRouteDecision(req.nextUrl.pathname);
  if (decision === "redirect") return NextResponse.redirect(new URL("/portal", req.nextUrl));
  if (decision === "forbid") return NextResponse.json({ error: "Forbidden" }, { status: 403 });
});

// Client report links (/r/<token>) are public and secret: never cached by a shared proxy or the
// browser, never indexed. Applied on every response for the path, whoever is signed in.
export default ((...args: Parameters<typeof guard>) => {
  const res = (guard as (...a: unknown[]) => unknown)(...args);
  const req = args[0] as { nextUrl: { pathname: string }; headers: Headers };
  if (!isClientSurfacePath(req.nextUrl.pathname)) return res;
  const harden = (r: unknown) => {
    // Mark the request so the root layout renders a neutral brand (src/lib/platform/client-surface.ts).
    const forwarded = new Headers(req.headers);
    forwarded.set(CLIENT_SURFACE_HEADER, "1");
    const out = (r as Response | undefined | null) ?? NextResponse.next({ request: { headers: forwarded } });
    out.headers.set("Cache-Control", "private, no-store");
    out.headers.set("X-Robots-Tag", "noindex, nofollow");
    return out;
  };
  // baseAuth answers a promise at runtime; the handler is called directly in unit tests.
  return res instanceof Promise ? res.then(harden) : harden(res);
}) as typeof guard;

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
