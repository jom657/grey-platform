import type { GbpAutomationConfig, GbpReviewRecord } from "@prisma/client";
import prisma from "@/lib/prisma";
import { notifyDiscord } from "@/lib/notifications/discord";
import { sendSystemMessageToProject } from "@/lib/whatsapp/agent-send";
import type { GbpWhatsappNotify } from "./config";
import { gbpAlertContent, type GbpAlertKind } from "./format";

export const DEFAULT_GBP_WA: GbpWhatsappNotify = {
  enabled: false,
  onNewReview: false,
  onNegativeReview: true,
  onAutoPosted: false,
};

/** Defensive parse of the stored notifyWhatsapp JSON blob. */
export function parseGbpWhatsapp(raw: unknown): GbpWhatsappNotify {
  if (!raw || typeof raw !== "object") return { ...DEFAULT_GBP_WA };
  const r = raw as Record<string, unknown>;
  const b = (k: keyof GbpWhatsappNotify) => (typeof r[k] === "boolean" ? (r[k] as boolean) : DEFAULT_GBP_WA[k]);
  return {
    enabled: b("enabled"),
    onNewReview: b("onNewReview"),
    onNegativeReview: b("onNegativeReview"),
    onAutoPosted: b("onAutoPosted"),
  };
}

const WA_KEY: Record<GbpAlertKind, keyof GbpWhatsappNotify> = {
  new: "onNewReview",
  negative: "onNegativeReview",
  autoPosted: "onAutoPosted",
};

export function shouldSendWhatsapp(settings: GbpWhatsappNotify, kind: GbpAlertKind): boolean {
  return settings.enabled && settings[WA_KEY[kind]];
}

/**
 * Best-effort multi-channel alert for one GBP review event. Never throws — a
 * failed alert must not break the monitor tick. Each channel is independently
 * gated by the per-client config.
 */
export async function notifyGbpReview(params: {
  config: GbpAutomationConfig;
  record: GbpReviewRecord;
  kind: GbpAlertKind;
}): Promise<void> {
  try {
    const { config, record, kind } = params;
    if (!config.alertsEnabled) return;
    const { subject, body } = gbpAlertContent(kind, record);

    const project = await prisma.project.findFirst({
      where: { clientAccountId: config.clientAccountId },
      select: { id: true, ownerId: true, members: { select: { id: true } } },
    });

    // In-app
    if (config.notifyInApp && project) {
      const userIds = new Set<string>([project.ownerId, ...project.members.map((m) => m.id)]);
      await prisma.notification.createMany({
        data: [...userIds].map((userId) => ({
          userId,
          type: "CUSTOM" as const,
          title: subject,
          message: body,
          linkUrl: "/tools/gbp",
        })),
      });
    }

    // Discord
    if (config.notifyDiscord) {
      await notifyDiscord("gbp-reviews", {
        embeds: [{ title: subject, description: body, color: kind === "negative" ? 0xef4444 : 0x10b981 }],
      });
    }

    // WhatsApp (client's linked group)
    const wa = parseGbpWhatsapp(config.notifyWhatsapp);
    if (shouldSendWhatsapp(wa, kind) && project) {
      const res = await sendSystemMessageToProject({ projectId: project.id, body: `${subject}\n\n${body}` });
      if (!res.ok && res.code !== "WRONG_PROVIDER") {
        console.error(`[gbp-notify] whatsapp send failed (${res.code}): ${res.error}`);
      }
    }
  } catch (err) {
    console.error("[gbp-notify] unexpected error:", err instanceof Error ? err.message : err);
  }
}
