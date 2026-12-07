// Where a signed-in AGENCY user may go (spec §6.4 "hard fence"). Used by
// src/proxy.ts for every request from an agency session.
//   allow    → the portal, the public intake form, sign-in, Next.js assets, static files
//   redirect → any other page goes to /portal
//   forbid   → any other API route answers 403

import { verifyPreviewToken } from "@/lib/agencies/preview-token";

const STATIC_FILE = /\.(?:png|jpe?g|gif|svg|ico|webp|avif|css|js|map|txt|woff2?|ttf)$/i;

function under(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

export function agencyRouteDecision(pathname: string): "allow" | "redirect" | "forbid" {
  if (under(pathname, "/portal") || under(pathname, "/start")) return "allow";
  // Public, secret client report links (/r/<token>) open for everyone, agency staff included.
  if (pathname.startsWith("/r/")) return "allow";
  // So are the client's access page links (/access/<token>).
  if (pathname.startsWith("/access/")) return "allow";
  if (under(pathname, "/api/auth")) return "allow";
  if (pathname === "/login" || pathname === "/client-login") return "allow";
  if (under(pathname, "/_next")) return "allow";
  if (under(pathname, "/api")) return "forbid";
  // Static files at the site root only (/favicon-32.png), never a dotted page path.
  if (STATIC_FILE.test(pathname) && pathname.lastIndexOf("/") === 0) return "allow";
  return "redirect";
}

/**
 * Non-agency sessions on the portal ("Preview as agency"). Outside /portal:
 * "none" (this opens no other route). On /portal: "pass" only for an ADMIN
 * whose preview cookie verifies, hasn't expired and was signed for that same
 * user; everyone else is sent to sign-in. Pages re-check all of this, plus the
 * database role, through portalAuth().
 */
export function portalPreviewDecision(
  pathname: string,
  user: { role?: string | null; userId?: string | null } | null | undefined,
  cookie: string | null | undefined,
): "none" | "pass" | "redirect" {
  if (!under(pathname, "/portal")) return "none";
  if (user?.role !== "ADMIN" || !user.userId) return "redirect";
  const preview = verifyPreviewToken(cookie);
  return preview && preview.adminUserId === user.userId ? "pass" : "redirect";
}
