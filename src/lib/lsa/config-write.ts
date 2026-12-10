import { z } from "zod";
import { Prisma } from "@prisma/client";
import prisma from "@/lib/prisma";
import { notifyWhatsappSchema } from "@/lib/lsa/config-schema";

/**
 * The one write path for an LSA auto-reply config, for the team page and the
 * agency portal. A save merges: a key that is left out keeps its stored value,
 * and a key outside `allowed` is ignored. (Before this, a save that left out
 * the optional switches wrote them back as defaults.)
 */

const followupSchema = z.object({
  delayMinutes: z.number().int().positive(),
  template: z.string().trim().min(1),
});

/** The full form, as the team page sends it. */
export const lsaConfigSchema = z.object({
  lsaCustomerId: z.string().trim().min(1),
  businessName: z.string().trim().optional().nullable(),
  businessInfo: z.string().trim().optional().nullable(),
  replyInstructions: z.string().trim().optional().nullable(),
  initialTemplate: z.string().trim().min(1, "An initial reply template is required"),
  followups: z.array(followupSchema).max(4, "At most 4 follow-ups"),
  afterHoursTemplate: z.string().trim().optional().nullable(),
  noPhoneTemplate: z.string().trim().optional().nullable(),
  businessHours: z.object({ start: z.number().int().min(0).max(23), end: z.number().int().min(0).max(23) }).nullable(),
  timezone: z
    .string()
    .trim()
    .min(1)
    .refine((v) => {
      try {
        new Intl.DateTimeFormat("en-US", { timeZone: v });
        return true;
      } catch {
        return false;
      }
    }, "Invalid timezone"),
  alertsEnabled: z.boolean(),
  notifyWhatsapp: notifyWhatsappSchema.optional(),
  rateInstructions: z.string().trim().optional().nullable(),
  autoRateEnabled: z.boolean().optional(),
  autoRateAutoSubmit: z.boolean().optional(),
  rateMessageAnalysis: z.boolean().optional(),
  rateCallAnalysis: z.boolean().optional(),
  callTranscription: z.boolean().optional(),
  weeklyReportEnabled: z.boolean().optional(),
  portalSyncEnabled: z.boolean().optional(),
});

export type LsaConfigInput = z.infer<typeof lsaConfigSchema>;

/** A partial save: every key optional, plus the two the full form never carries. */
export const lsaConfigPatchSchema = lsaConfigSchema
  .omit({ lsaCustomerId: true })
  .partial()
  .extend({
    enabled: z.boolean().optional(),
    sensitivity: z.number().int().min(0).max(100).optional(),
  });

export type LsaConfigPatch = z.infer<typeof lsaConfigPatchSchema>;

/** What an agency may change from the portal. */
export const LSA_AGENCY_FIELDS = [
  "enabled",
  "businessName",
  "businessInfo",
  "replyInstructions",
  "initialTemplate",
  "followups",
  "afterHoursTemplate",
  "noPhoneTemplate",
  "businessHours",
  "timezone",
  "alertsEnabled",
  "sensitivity",
  "notifyWhatsapp",
  "rateInstructions",
  "autoRateEnabled",
  "autoRateAutoSubmit",
  "weeklyReportEnabled",
] as const;

/** The team also controls the switches that cost us money or touch Google. */
export const LSA_TEAM_FIELDS = [
  ...LSA_AGENCY_FIELDS,
  "portalSyncEnabled",
  "callTranscription",
  "rateMessageAnalysis",
  "rateCallAnalysis",
] as const;

const JSON_FIELDS = new Set(["businessHours", "notifyWhatsapp"]);

export async function saveLsaConfig(
  lsaCustomerId: string,
  patch: Partial<LsaConfigPatch>,
  allowed: readonly string[],
): Promise<{ ok: true } | { error: string }> {
  const parsed = lsaConfigPatchSchema.safeParse(patch);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Invalid input" };

  const data: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(parsed.data)) {
    if (value === undefined || !allowed.includes(key)) continue;
    data[key] = JSON_FIELDS.has(key) && value === null ? Prisma.DbNull : value;
  }

  const existing = await prisma.lsaAutomationConfig.findUnique({
    where: { lsaCustomerId },
    select: { initialTemplate: true },
  });
  if (!existing && typeof data.initialTemplate !== "string") {
    return { error: "An initial reply template is required" };
  }

  await prisma.lsaAutomationConfig.upsert({
    where: { lsaCustomerId },
    // Anything left out takes the column default.
    create: { ...data, lsaCustomerId } as Prisma.LsaAutomationConfigUncheckedCreateInput,
    update: data as Prisma.LsaAutomationConfigUncheckedUpdateInput,
  });
  return { ok: true };
}
