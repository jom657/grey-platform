// Where a signed-in CLIENT user may go. End clients are view-only (spec §5.5): their one page is
// their report at /my-report. Every other PAGE (the old MagnetOS client area: dashboard, projects,
// tasks, tickets, profile, ...) redirects there. API routes and server actions are not touched here:
// `auth()` returns null for CLIENT (src/lib/auth.ts), so every one that checks it refuses a client. Sign-in, sign-out, public links and static assets stay reachable.

const STATIC_FILE = /\.(?:png|jpe?g|gif|svg|ico|webp|avif|css|js|map|txt|woff2?|ttf)$/i;

function under(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

const ALLOWED = [
  "/my-report",
  "/client-login",
  "/login",
  "/forgot-password",
  "/reset-password",
  "/register",
  "/api", // includes /api/auth (sign-out); route handlers do their own checks
  "/_next",
  "/r", // public report links
  "/access", // public access page links
  "/join", // agency invite links (Join signs in as the invited person)
  "/unsubscribe",
  "/privacy",
  "/terms",
  "/connect",
  "/start",
  "/guide", // the user guide (static, anyone with the link)
];

export function clientRouteDecision(pathname: string): "allow" | "redirect" {
  if (ALLOWED.some((p) => under(pathname, p))) return "allow";
  if (STATIC_FILE.test(pathname)) return "allow";
  return "redirect";
}
