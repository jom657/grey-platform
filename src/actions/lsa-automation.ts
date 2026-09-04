"use server";

import { z } from "zod";
import { revalidatePath } from "next/cache";
import prisma from "@/lib/prisma";
import { requireAdminOrManager } from "@/lib/agents/auth";
import { magnetQuery, isMagnetConfigured } from "@/lib/magnet/db";
import { buildProjectLookup } from "@/lib/magnet/mapping";
import { Prisma } from "@prisma/client";
import type { LsaAutomationConfig } from "@prisma/client";

const TOOLS_PATH = "/tools/lsa";

export type LsaAccountView = {
  lsaCustomerId: string;
  businessName: string;
  magnetClientId: number;
  projectId: string | null;
  projectName: string | null;
  enabled: boolean;
  hasConfig: boolean;
};

function splitIds(raw: string | null): string[] {
  return (raw ?? "").split(",").map((s) => s.trim()).filter((s) => s.length > 0);
}

export async function listLsaAccounts(): Promise<LsaAccountView[]> {
  await requireAdminOrManager();
  if (!isMagnetConfigured()) return [];

  const clients = await magnetQuery<{ id: number; business_name: string; lsa_customer_id: string | null }>(
    "SELECT id, business_name, lsa_customer_id FROM clients WHERE lsa_customer_id IS NOT NULL AND lsa_customer_id <> ''"
  );

  const configs = await prisma.lsaAutomationConfig.findMany();
  const configByCust = new Map(configs.map((c) => [c.lsaCustomerId, c]));
  const projectLookup = await buildProjectLookup(clients.map((c) => c.id));

  const rows: LsaAccountView[] = [];
  for (const c of clients) {
    const proj = projectLookup.get(c.id);
    for (const custId of splitIds(c.lsa_customer_id)) {
      const cfg = configByCust.get(custId);
      rows.push({
        lsaCustomerId: custId,
        businessName: c.business_name,
        magnetClientId: c.id,
        projectId: proj?.projectId ?? null,
        projectName: proj?.projectName ?? null,
        enabled: cfg?.enabled ?? false,
        hasConfig: !!cfg,
      });
    }
  }
  return rows;
}

export async function getLsaConfig(lsaCustomerId: string): Promise<LsaAutomationConfig | null> {
  await requireAdminOrManager();
  return prisma.lsaAutomationConfig.findUnique({ where: { lsaCustomerId } });
}

const followupSchema = z.object({
  delayMinutes: z.number().int().positive(),
  template: z.string().trim().min(1),
});

const configSchema = z.object({
  lsaCustomerId: z.string().trim().min(1),
  businessName: z.string().trim().optional().nullable(),
  businessInfo: z.string().trim().optional().nullable(),
  replyInstructions: z.string().trim().optional().nullable(),
  initialTemplate: z.string().trim().min(1, "An initial reply template is required"),
  followups: z.array(followupSchema).max(4, "At most 4 follow-ups"),
  afterHoursTemplate: z.string().trim().optional().nullable(),
  noPhoneTemplate: z.string().trim().optional().nullable(),
  businessHours: z.object({ start: z.number().int().min(0).max(23), end: z.number().int().min(0).max(23) }).nullable(),
  timezone: z.string().trim().min(1),
  alertsEnabled: z.boolean(),
});

export type LsaConfigInput = z.infer<typeof configSchema>;

export async function upsertLsaConfig(input: LsaConfigInput): Promise<{ ok: true } | { error: string }> {
  await requireAdminOrManager();
  const parsed = configSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Invalid input" };
  const d = parsed.data;
  await prisma.lsaAutomationConfig.upsert({
    where: { lsaCustomerId: d.lsaCustomerId },
    create: {
      lsaCustomerId: d.lsaCustomerId,
      businessName: d.businessName ?? null,
      businessInfo: d.businessInfo ?? null,
      replyInstructions: d.replyInstructions ?? null,
      initialTemplate: d.initialTemplate,
      followups: d.followups,
      afterHoursTemplate: d.afterHoursTemplate ?? null,
      noPhoneTemplate: d.noPhoneTemplate ?? null,
      businessHours: d.businessHours ?? Prisma.DbNull,
      timezone: d.timezone,
      alertsEnabled: d.alertsEnabled,
    },
    update: {
      businessName: d.businessName ?? null,
      businessInfo: d.businessInfo ?? null,
      replyInstructions: d.replyInstructions ?? null,
      initialTemplate: d.initialTemplate,
      followups: d.followups,
      afterHoursTemplate: d.afterHoursTemplate ?? null,
      noPhoneTemplate: d.noPhoneTemplate ?? null,
      businessHours: d.businessHours ?? Prisma.DbNull,
      timezone: d.timezone,
      alertsEnabled: d.alertsEnabled,
    },
  });
  revalidatePath(TOOLS_PATH);
  return { ok: true };
}

export async function toggleLsaAutomation(
  lsaCustomerId: string,
  enabled: boolean
): Promise<{ ok: true } | { error: string }> {
  await requireAdminOrManager();
  const existing = await prisma.lsaAutomationConfig.findUnique({ where: { lsaCustomerId } });
  if (!existing) return { error: "Configure the account before enabling it." };
  await prisma.lsaAutomationConfig.update({ where: { lsaCustomerId }, data: { enabled } });
  revalidatePath(TOOLS_PATH);
  return { ok: true };
}
