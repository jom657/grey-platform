// One OAuth provider per network (LinkedIn, Pinterest, X, WordPress.com,
// Blogger, Tumblr). The shared connect routes, connection store and blog
// channel connector drive every provider through this interface.
// Spec: docs/superpowers/specs/2026-11-25-social-oauth-connections-design.md
import type { SocialChannel } from "@prisma/client";

export const SOCIAL_PROVIDER_IDS = ["linkedin", "pinterest", "x", "wordpresscom", "blogger", "tumblr"] as const;
export type SocialProviderId = (typeof SOCIAL_PROVIDER_IDS)[number];

export type AppCreds = { clientId: string; clientSecret: string };

export type TokenSet = {
  accessToken: string;
  refreshToken?: string | null;
  /** Seconds until the access token expires; null/undefined = doesn't expire. */
  expiresIn?: number | null;
  /** Provider-specific extras from the token response (WordPress.com returns the blog chosen at sign-in). */
  extra?: Record<string, string>;
};

export type SocialAccount = { id: string; name: string };
export type SocialTarget = { id: string; name: string; url?: string | null };

export type PublishInput = {
  /** The channel text the writer drafted (and the team may have edited). */
  text: string;
  /** Live blog URL, or null when the post isn't on the client's website. */
  link: string | null;
  /** Public featured-image URL (signed MagnetOS URL, or a Drive link on localhost). */
  imageUrl?: string | null;
  /** The blog post's title. */
  title?: string | null;
};

export type PublishTarget = { accountId: string | null; targetId: string; targetUrl: string | null };

export interface SocialProvider {
  id: SocialProviderId;
  /** Human name: "LinkedIn", "X", … */
  label: string;
  channel: SocialChannel;
  /** Env vars `${envPrefix}_CLIENT_ID` / `${envPrefix}_CLIENT_SECRET`. */
  envPrefix: string;
  /** X needs PKCE (S256). */
  usesPkce?: boolean;
  /** What the target is called in the UI: "page", "board", "blog", "account". */
  targetNoun: string;
  scopes(): string[];
  authUrl(p: { creds: AppCreds; redirectUri: string; state: string; codeChallenge?: string }): string;
  exchangeCode(p: { creds: AppCreds; redirectUri: string; code: string; codeVerifier?: string }): Promise<TokenSet>;
  /** Absent when tokens don't expire (WordPress.com). */
  refresh?(p: { creds: AppCreds; refreshToken: string }): Promise<TokenSet>;
  account(token: string): Promise<SocialAccount>;
  /** Where posts can go. One target → saved at once; several → the team picks. */
  targets(token: string, account: SocialAccount, tokens: TokenSet): Promise<SocialTarget[]>;
  publish(token: string, target: PublishTarget, input: PublishInput): Promise<{ externalId: string; url?: string }>;
}
