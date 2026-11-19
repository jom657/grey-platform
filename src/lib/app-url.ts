/**
 * The public MagnetOS URL a sidecar agent uses to reach token-scoped job routes
 * (blog videos, video editor). Localhost can't be reached from the sidecar.
 */
export function publicAppUrl(): string {
  const u = process.env.NEXT_PUBLIC_APP_URL ?? "";
  if (!/^https:\/\//.test(u) || /localhost|127\.0\.0\.1/.test(u))
    throw new Error(
      "Videos need a public MagnetOS URL the sidecar can reach (NEXT_PUBLIC_APP_URL is not https or is localhost). Run this from staging or production."
    );
  return u;
}

/**
 * `path` on the app's public URL, for browser redirects (NEXT_PUBLIC_APP_URL,
 * then NEXTAUTH_URL, then localhost). On Railway `req.url` carries the server's
 * own address (localhost:3000), so redirects built from it send people to localhost.
 */
export function appUrl(path: string): URL {
  const base = process.env.NEXT_PUBLIC_APP_URL || process.env.NEXTAUTH_URL || "http://localhost:3000";
  return new URL(path, base);
}
