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
