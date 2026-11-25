// The connect flow redirects back with short codes, never free text, so a
// crafted link can't put its own words in a MagnetOS toast. Client-safe.

export const SOCIAL_LABELS: Record<string, string> = {
  linkedin: "LinkedIn",
  pinterest: "Pinterest",
  x: "X",
  wordpresscom: "WordPress.com",
  blogger: "Blogger",
  tumblr: "Tumblr",
};

const ERROR_TEXT = {
  expired: (l: string) => `The ${l} sign-in link expired. Try again.`,
  wrong_user: () => "Sign in as the person who started the connection, then try again.",
  cancelled: (l: string) => `Connecting ${l} was cancelled.`,
  no_code: (l: string) => `${l} didn't finish the sign-in. Try again.`,
  not_configured: (l: string) => `${l} isn't set up yet.`,
  no_targets: (l: string) => `That ${l} account has nowhere MagnetOS can post.`,
  white_label: () => "This client belongs to a white-label agency, so it can't use Magnet's apps.",
  failed: (l: string) => `Couldn't connect ${l}. Try again.`,
} as const;

export type SocialConnectErrorCode = keyof typeof ERROR_TEXT;
export type SocialConnectStatus = "connected" | "pick" | "error";

export function socialConnectMessage(provider: string, status: SocialConnectStatus, code: string | null): string {
  const label = SOCIAL_LABELS[provider] ?? "The account";
  if (status === "connected") return `${label} connected.`;
  if (status === "pick") return `Pick where ${label} posts go in Blog settings → ${label}.`;
  const fn = code && code in ERROR_TEXT ? ERROR_TEXT[code as SocialConnectErrorCode] : ERROR_TEXT.failed;
  return fn(label);
}
