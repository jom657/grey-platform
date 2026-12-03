import { assertOutboundAllowed } from "@/lib/platform/outbound";
export type DiscordChannelKey =
  | "email-tasks"
  | "meeting-notes"
  | "client-requests"
  | "whatsapp-tasks"
  | "forum-mentions"
  | "website-maintenance"
  | "lsa-leads"
  | "gbp-reviews"
  | "photo-optimization"
  | "blog-syndication"
  | "video-editor"
  | "monthly-highlights"
  | "agency-leads"
  | "platform-health";

export interface DiscordEmbedField {
  name: string;
  value: string;
  inline?: boolean;
}

export interface DiscordEmbed {
  title?: string;
  description?: string;
  url?: string;
  color?: number;
  fields?: DiscordEmbedField[];
  footer?: { text: string };
  timestamp?: string;
}

export interface DiscordPayload {
  content?: string;
  embeds?: DiscordEmbed[];
}

const ENV_VAR_BY_CHANNEL: Record<DiscordChannelKey, string> = {
  "email-tasks": "DISCORD_WEBHOOK_EMAIL_TASKS",
  "meeting-notes": "DISCORD_WEBHOOK_MEETING_NOTES",
  "client-requests": "DISCORD_WEBHOOK_CLIENT_REQUESTS",
  "whatsapp-tasks": "DISCORD_WEBHOOK_WHATSAPP_TASKS",
  "forum-mentions": "DISCORD_WEBHOOK_FORUM_MENTIONS",
  "website-maintenance": "DISCORD_WEBHOOK_WEBSITE_MAINTENANCE",
  "lsa-leads": "DISCORD_WEBHOOK_LSA_LEADS",
  "gbp-reviews": "DISCORD_WEBHOOK_GBP_REVIEWS",
  "photo-optimization": "DISCORD_WEBHOOK_PHOTO_OPTIMIZATION",
  "blog-syndication": "DISCORD_WEBHOOK_BLOG_SYNDICATION",
  "video-editor": "DISCORD_WEBHOOK_VIDEO_EDITOR",
  "monthly-highlights": "DISCORD_WEBHOOK_MONTHLY_HIGHLIGHTS",
  "agency-leads": "DISCORD_WEBHOOK_AGENCY_LEADS",
  "platform-health": "DISCORD_WEBHOOK_PLATFORM_HEALTH",
};

// Fire-and-forget Discord webhook post. NEVER throws — Discord failures
// must not break the work that triggered the notification.
//
// Missing env var for the channel = silent no-op (intentional). This is
// how we ship `email-tasks` today without forcing the user to also wire
// up `client-requests` + `whatsapp-tasks` env vars on day 1.
export async function notifyDiscordResult(
  channel: DiscordChannelKey,
  payload: DiscordPayload,
): Promise<boolean> {
  const url = process.env[ENV_VAR_BY_CHANNEL[channel]];
  // Safe mode: refuse, but never block the caller (Discord is fire-and-forget).
  if (url) {
    try {
      assertOutboundAllowed("discord", "discord");
    } catch (err) {
      console.warn(`[notifyDiscord:${channel}] ${(err as Error).message}`);
      return false;
    }
  }
  if (!url) {
    // Debug-only — don't escalate.
    return false;
  }

  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => "<unreadable>");
      console.error(
        `[notifyDiscord:${channel}] webhook returned ${res.status}: ${body.slice(0, 200)}`,
      );
      return false;
    }
    return true;
  } catch (err) {
    console.error(`[notifyDiscord:${channel}] fetch failed:`, err);
    return false;
  }
}

export async function notifyDiscord(
  channel: DiscordChannelKey,
  payload: DiscordPayload,
): Promise<void> {
  await notifyDiscordResult(channel, payload);
}
