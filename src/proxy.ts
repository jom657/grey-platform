import { NextResponse } from "next/server";
import { baseAuth } from "@/lib/auth";
import { agencyRouteDecision, portalPreviewDecision } from "@/lib/platform/agency-routes";
import { PREVIEW_COOKIE } from "@/lib/agencies/preview-token";
import { hiddenModuleDecision } from "@/lib/platform/modules";

// Hard fence for agency staff (spec §6.4): an AGENCY session reaches only the
// portal, the intake form, sign-in and static assets. Other pages redirect to
// /portal and other API routes answer 403. Every other session passes through
// untouched (pages and actions do their own checks, as before).
export default baseAuth((req) => {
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

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
