import type { SocialChannel } from "@prisma/client";
import { SOCIAL_PROVIDER_IDS, type AppCreds, type SocialProvider, type SocialProviderId } from "../types";
import { linkedinProvider } from "./linkedin";
import { pinterestProvider } from "./pinterest";
import { xProvider } from "./x";
import { wordpressComProvider } from "./wordpresscom";
import { bloggerProvider } from "./blogger";
import { tumblrProvider } from "./tumblr";

const PROVIDERS: Record<SocialProviderId, SocialProvider> = {
  linkedin: linkedinProvider,
  pinterest: pinterestProvider,
  x: xProvider,
  wordpresscom: wordpressComProvider,
  blogger: bloggerProvider,
  tumblr: tumblrProvider,
};

export function isSocialProviderId(id: string): id is SocialProviderId {
  return (SOCIAL_PROVIDER_IDS as readonly string[]).includes(id);
}

export function getSocialProvider(id: string): SocialProvider | null {
  return isSocialProviderId(id) ? PROVIDERS[id] : null;
}

export function providerForChannel(channel: SocialChannel): SocialProvider | null {
  return Object.values(PROVIDERS).find((p) => p.channel === channel) ?? null;
}

export function allSocialProviders(): SocialProvider[] {
  return SOCIAL_PROVIDER_IDS.map((id) => PROVIDERS[id]);
}

/** The app's client id + secret from env, or null when not set up. */
export function appCreds(p: SocialProvider): AppCreds | null {
  const clientId = process.env[`${p.envPrefix}_CLIENT_ID`];
  const clientSecret = process.env[`${p.envPrefix}_CLIENT_SECRET`];
  return clientId && clientSecret ? { clientId, clientSecret } : null;
}

/** Same path for every provider: /api/integrations/<id>/oauth/callback. */
export function socialRedirectUri(p: SocialProvider): string {
  return `${(process.env.NEXT_PUBLIC_APP_URL ?? "").replace(/\/+$/, "")}/api/integrations/${p.id}/oauth/callback`;
}
