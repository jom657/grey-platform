import type { DiscordEmbed } from "./discord";
import { getPlatformBrand } from "@/lib/platform/brand";

export type RequestCategory = "FEATURE" | "BUG" | "CONTENT" | "SEO_CONCERN" | "OTHER";
export type Priority = "LOW" | "MEDIUM" | "HIGH" | "URGENT";

const CATEGORY_EMOJI: Record<RequestCategory, string> = {
  FEATURE: "✨",
  BUG: "🐞",
  CONTENT: "📝",
  SEO_CONCERN: "🔍",
  OTHER: "📌",
};

const PRIORITY_EMOJI: Record<Priority, string> = {
  URGENT: "🚨",
  HIGH: "🔴",
  MEDIUM: "🟡",
  LOW: "⚪",
};

const PRIORITY_COLOR: Record<Priority, number> = {
  URGENT: 0xed4245, // Discord red
  HIGH: 0xf59e0b,   // amber
  MEDIUM: 0x3b82f6, // blue
  LOW: 0x9ca3af,    // gray
};

export interface EmailTaskEmbedInput {
  projectName: string;
  taskTitle: string;
  taskDescription: string;
  requestCategory: RequestCategory;
  priority: Priority;
  sourceFromEmail: string;
  taskUrl: string;
  createdAt: Date;
}

const MAX_EXCERPT = 400;

function truncate(s: string, max: number): string {
  if (s.length <= max) return s;
  return s.slice(0, max - 1) + "…";
}

export function buildEmailTaskEmbed(input: EmailTaskEmbedInput): DiscordEmbed {
  const excerpt = truncate(input.taskDescription.trim(), MAX_EXCERPT);
  return {
    title: `📧 New email task — ${input.projectName}`,
    description: `**${input.taskTitle}**\n\n${excerpt}`,
    url: input.taskUrl,
    color: PRIORITY_COLOR[input.priority],
    fields: [
      {
        name: "Category",
        value: `${CATEGORY_EMOJI[input.requestCategory]} ${input.requestCategory}`,
        inline: true,
      },
      {
        name: "Priority",
        value: `${PRIORITY_EMOJI[input.priority]} ${input.priority}`,
        inline: true,
      },
      {
        name: "From",
        value: input.sourceFromEmail,
        inline: false,
      },
    ],
    footer: { text: `${getPlatformBrand().name} · Email Tasks · 🤖 Auto-imported` },
    timestamp: input.createdAt.toISOString(),
  };
}
