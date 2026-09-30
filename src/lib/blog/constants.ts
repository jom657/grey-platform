import type { SocialChannel } from "@prisma/client";

export const BLOG_AUTOMATION_KEY = "blog-social";

export const ALL_CHANNELS: SocialChannel[] = ["GBP", "FACEBOOK", "INSTAGRAM", "LINKEDIN", "X", "PINTEREST"];

/** Channels with a live connector (keep in sync with src/lib/blog/channels/index.ts). Others publish as Manual drafts. */
export const CONNECTED_CHANNELS: SocialChannel[] = ["GBP"];

export const CHANNEL_LIMITS: Record<SocialChannel, number> = {
  GBP: 1500,
  FACEBOOK: 3000,
  INSTAGRAM: 2200,
  LINKEDIN: 3000,
  X: 280,
  PINTEREST: 500,
};

export const CHANNEL_LABELS: Record<SocialChannel, string> = {
  GBP: "Google Business Profile",
  FACEBOOK: "Facebook",
  INSTAGRAM: "Instagram",
  LINKEDIN: "LinkedIn",
  X: "X (Twitter)",
  PINTEREST: "Pinterest",
};

export const BLOG_LIMITS = {
  titleMax: 60,
  metaMin: 50,
  metaMax: 155,
  wordsMin: 800,
  wordsMax: 1500,
  minH2: 2,
  minInternalLinks: 2,
} as const;
