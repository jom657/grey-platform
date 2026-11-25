import type { SocialChannel } from "@prisma/client";

export const BLOG_AUTOMATION_KEY = "blog-social";

/** Social posting is on: the writer drafts one text per channel in the client's Blog settings. */
export const SOCIAL_ENABLED = true;

export const ALL_CHANNELS: SocialChannel[] = [
  "GBP",
  "FACEBOOK",
  "INSTAGRAM",
  "LINKEDIN",
  "X",
  "PINTEREST",
  "WORDPRESS_COM",
  "BLOGGER",
  "TUMBLR",
];

/**
 * Channels with a connector (keep in sync with src/lib/blog/channels/index.ts).
 * A connector channel still saves as a Manual draft for a client that hasn't
 * connected it (submit.ts checks isConnected).
 */
export const CONNECTED_CHANNELS: SocialChannel[] = [
  "GBP",
  "FACEBOOK",
  "INSTAGRAM",
  "LINKEDIN",
  "X",
  "PINTEREST",
  "WORDPRESS_COM",
  "BLOGGER",
  "TUMBLR",
];

/** Syndication blogs: the text is a short standalone summary, posted with a link back to the full post. */
export const SYNDICATION_CHANNELS: SocialChannel[] = ["WORDPRESS_COM", "BLOGGER", "TUMBLR"];

export const CHANNEL_LIMITS: Record<SocialChannel, number> = {
  GBP: 1500,
  FACEBOOK: 3000,
  INSTAGRAM: 2200,
  LINKEDIN: 3000,
  // X adds the post link (23 characters) at publish when it fits.
  X: 280,
  PINTEREST: 500,
  WORDPRESS_COM: 3000,
  BLOGGER: 3000,
  TUMBLR: 3000,
};

export const CHANNEL_LABELS: Record<SocialChannel, string> = {
  GBP: "Google Business Profile",
  FACEBOOK: "Facebook",
  INSTAGRAM: "Instagram",
  LINKEDIN: "LinkedIn",
  X: "X (Twitter)",
  PINTEREST: "Pinterest",
  WORDPRESS_COM: "WordPress.com",
  BLOGGER: "Blogger",
  TUMBLR: "Tumblr",
};

// Matches the agency's blog-pipeline skill + the reviewed sample drafts
// (1,600-2,000 words, short answer block, symptom/decision tables, FAQ).
export const BLOG_LIMITS = {
  titleMax: 60,
  metaMin: 120,
  metaMax: 160,
  wordsMin: 800,
  wordsMax: 2200,
  minH2: 3,
  minFaq: 3,
  minInternalLinks: 2,
} as const;

/** Agency-wide banned AI buzzwords (content-kb.md). Matched as whole words, any ending. */
export const BANNED_WORDS = [
  "seamless",
  "seamlessly",
  "meticulous",
  "meticulously",
  "navigate",
  "navigating",
  "bespoke",
  "leverage",
  "leveraging",
  "game-changer",
  "game changer",
  "dive into",
  "delve",
  "foster",
  "fostering",
  "groundbreaking",
  "unlock",
  "unveil",
  "unveiled",
] as const;

/** shorts-titles-captions: generic tags that say nothing. */
export const BANNED_HASHTAGS = [
  "#fyp",
  "#foryou",
  "#foryoupage",
  "#viral",
  "#free",
  "#trending",
  "#explore",
  "#reels",
  "#shorts",
  "#instagood",
] as const;
