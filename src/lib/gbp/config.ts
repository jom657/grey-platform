import prisma from "@/lib/prisma";
import type { GbpAutomationConfig } from "@prisma/client";

/** Shape of the WhatsApp alert toggles stored in GbpAutomationConfig.notifyWhatsapp. */
export type GbpWhatsappNotify = {
  enabled: boolean;
  onNewReview: boolean;
  onNegativeReview: boolean;
  onAutoPosted: boolean;
};

/** All admin-editable config fields. Mirrors LsaAutomationConfig's editable set. */
export type GbpConfigInput = {
  enabled: boolean;
  monitorEnabled: boolean;
  replyMode: "MANUAL" | "AUTO_DRAFT" | "AUTO_POST";
  autoPostMinStars: number;
  signature: string | null;
  replyInstructions: string | null;
  alertsEnabled: boolean;
  notifyDiscord: boolean;
  notifyInApp: boolean;
  notifyEmail: boolean;
  notifyWhatsapp: GbpWhatsappNotify | null;
  negativeThreshold: number;
  timezone: string;
};

const FIELDS: (keyof GbpConfigInput)[] = [
  "enabled",
  "monitorEnabled",
  "replyMode",
  "autoPostMinStars",
  "signature",
  "replyInstructions",
  "alertsEnabled",
  "notifyDiscord",
  "notifyInApp",
  "notifyEmail",
  "notifyWhatsapp",
  "negativeThreshold",
  "timezone",
];

/** Keep only whitelisted, defined fields — never trust a raw client patch. */
export function pickGbpConfigPatch(input: Partial<GbpConfigInput>): Partial<GbpConfigInput> {
  const out: Record<string, unknown> = {};
  for (const k of FIELDS) if (input[k] !== undefined) out[k] = input[k];
  return out as Partial<GbpConfigInput>;
}

/** Load the per-client config, creating a dormant (all-off) row on first access. */
export async function getOrCreateGbpConfig(clientAccountId: string): Promise<GbpAutomationConfig> {
  const existing = await prisma.gbpAutomationConfig.findUnique({ where: { clientAccountId } });
  if (existing) return existing;
  return prisma.gbpAutomationConfig.create({ data: { clientAccountId } });
}
