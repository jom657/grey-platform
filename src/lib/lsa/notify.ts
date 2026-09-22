import type { LsaAutomationConfig, LsaLead } from "@prisma/client";
import { sendSystemMessageToProject } from "@/lib/whatsapp/agent-send";
import { resolveProjectForLsaCustomer } from "./notify-resolve";
import { formatNotification, humanizeService, type LsaNotifyEvent } from "./format";

export type { LsaNotifyEvent } from "./format";

export type NotifyWhatsappSettings = {
  enabled: boolean;
  onNewLead: boolean;
  onConsumerReply: boolean;
  onAutoReply: boolean;
  onSequenceComplete: boolean;
};

export const DEFAULT_NOTIFY_WHATSAPP: NotifyWhatsappSettings = {
  enabled: false,
  onNewLead: false,
  onConsumerReply: false,
  onAutoReply: false,
  onSequenceComplete: false,
};

export function parseNotifyWhatsapp(raw: unknown): NotifyWhatsappSettings {
  if (!raw || typeof raw !== "object") return { ...DEFAULT_NOTIFY_WHATSAPP };
  const r = raw as Record<string, unknown>;
  const b = (k: keyof NotifyWhatsappSettings) =>
    typeof r[k] === "boolean" ? (r[k] as boolean) : false;
  return {
    enabled: b("enabled"),
    onNewLead: b("onNewLead"),
    onConsumerReply: b("onConsumerReply"),
    onAutoReply: b("onAutoReply"),
    onSequenceComplete: b("onSequenceComplete"),
  };
}

const EVENT_KEY: Record<LsaNotifyEvent, keyof NotifyWhatsappSettings> = {
  newLead: "onNewLead",
  consumerReply: "onConsumerReply",
  autoReply: "onAutoReply",
  sequenceComplete: "onSequenceComplete",
};

export function shouldNotify(
  settings: NotifyWhatsappSettings,
  event: LsaNotifyEvent
): boolean {
  return settings.enabled && settings[EVENT_KEY[event]];
}

/**
 * Best-effort WhatsApp alert for one LSA lead event. Callers invoke this from
 * inside their existing once-only guards, so no dedup is done here. Never
 * throws — a failed alert must not break ingestion or replies.
 */
export async function notifyLeadEvent(params: {
  config: LsaAutomationConfig | null;
  lead: LsaLead;
  event: LsaNotifyEvent;
  preview?: string | null;
  followupCount?: number;
  /** When the event actually happened (lead created / consumer replied). Falls
   *  back to now. Used so the alert shows the real event time, not send time. */
  at?: Date | null;
  /** Timezone to render the timestamp in (the agency display tz). */
  timeZone?: string | null;
}): Promise<void> {
  try {
    const { config, lead, event, preview, followupCount, at, timeZone } = params;
    if (!config) return;
    const settings = parseNotifyWhatsapp(config.notifyWhatsapp);
    if (!shouldNotify(settings, event)) return;

    const projectId = await resolveProjectForLsaCustomer(lead.lsaCustomerId);
    if (!projectId) return;

    const body = formatNotification(event, {
      service: humanizeService(lead.serviceId),
      at: at ?? new Date(),
      preview,
      followupCount,
      timeZone,
    });
    const res = await sendSystemMessageToProject({ projectId, body });
    if (!res.ok && res.code !== "WRONG_PROVIDER") {
      console.error(`[lsa-notify] send failed (${res.code}): ${res.error}`);
    }
  } catch (err) {
    console.error(
      "[lsa-notify] unexpected error:",
      err instanceof Error ? err.message : err
    );
  }
}
