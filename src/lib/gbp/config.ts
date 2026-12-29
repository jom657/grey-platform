import prisma from "@/lib/prisma";
import { Prisma, type GbpAutomationConfig } from "@prisma/client";
import { featureBlockFor } from "@/lib/agencies/features";

/**
 * The write side shared by the team and portal actions. `db` is `prisma` or `tenantDb(agencyId)`;
 * both are typed by the few delegate calls used here.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
export type GbpDb = {
  gbpPost: {
    findFirst(args: any): Promise<any>;
    updateMany(args: any): Promise<any>;
    updateManyAndReturn(args: any): Promise<any[]>;
    update(args: any): Promise<any>;
    create(args: any): Promise<any>;
  };
  gbpReviewRecord: {
    findFirst(args: any): Promise<any>;
    update(args: any): Promise<any>;
    updateMany(args: any): Promise<any>;
  };
  clientAccount: {
    findFirst(args: any): Promise<any>;
  };
  gbpAutomationConfig: {
    findFirst(args: any): Promise<any>;
    create(args: any): Promise<any>;
    update(args: any): Promise<any>;
  };
};
/* eslint-enable @typescript-eslint/no-explicit-any */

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
  // --- Local Posts automation (independent of the review fields above) ---
  postsEnabled: boolean;
  postAutoPublish: boolean;
  postContentStrategy: string; // PROFILE_ANGLES | TOPIC_CALENDAR | SIGNAL_DRIVEN | KB_GROUNDED
  postCadence: string; // WEEKLY | TWICE_WEEKLY | BIWEEKLY | MONTHLY
  postDriveFolderId: string | null;
  postCtaType: string;
  postCtaUrl: string | null;
  postInstructions: string | null;
  postTopics: { topics: string[]; cursor: number } | null;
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
  "postsEnabled",
  "postAutoPublish",
  "postContentStrategy",
  "postCadence",
  "postDriveFolderId",
  "postCtaType",
  "postCtaUrl",
  "postInstructions",
  "postTopics",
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

/**
 * What a client without saved settings shows: everything off, the column defaults of
 * GbpAutomationConfig. Not stored; the first save creates the row (`updateGbpConfigWith`).
 */
export function unsavedGbpConfig(clientAccountId: string): GbpAutomationConfig {
  const never = new Date(0);
  return {
    id: "unsaved",
    clientAccountId,
    enabled: false,
    monitorEnabled: false,
    replyMode: "MANUAL",
    autoPostMinStars: 4,
    signature: null,
    replyInstructions: null,
    alertsEnabled: true,
    notifyDiscord: false,
    notifyInApp: true,
    notifyEmail: false,
    notifyWhatsapp: null,
    negativeThreshold: 3,
    timezone: "America/New_York",
    monitorBaselineAt: null,
    postsEnabled: false,
    postAutoPublish: false,
    postContentStrategy: "PROFILE_ANGLES",
    postCadence: "WEEKLY",
    nextPostAt: null,
    postDriveFolderId: null,
    postCtaType: "LEARN_MORE",
    postCtaUrl: null,
    postInstructions: null,
    postTopics: null,
    postUsedImageFileIds: null,
    createdAt: never,
    updatedAt: never,
  };
}

/** What an agency may change (spec 6.2). Not the Drive folder: that is team-only. */
export const GBP_AGENCY_FIELDS: readonly (keyof GbpConfigInput)[] = [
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
  "postsEnabled",
  "postAutoPublish",
  "postContentStrategy",
  "postCadence",
  "postCtaType",
  "postCtaUrl",
  "postInstructions",
  "postTopics",
];

/** What the team may change: everything an agency may, plus the Drive folder. */
export const GBP_TEAM_FIELDS: readonly (keyof GbpConfigInput)[] = [...GBP_AGENCY_FIELDS, "postDriveFolderId"];

/**
 * Update the allowed config fields for one client through `db`, creating the row first when
 * missing (through `db`, so a tenant db's parent check applies). Checks `tool:gbp`.
 */
export async function updateGbpConfigWith(
  db: GbpDb,
  clientAccountId: string,
  patch: Partial<GbpConfigInput>,
  allowed: readonly (keyof GbpConfigInput)[],
): Promise<{ ok: true } | { error: string }> {
  // Prove the client is visible to this db first, so another agency's client is "Not found".
  const visible = await db.clientAccount.findFirst({ where: { id: clientAccountId }, select: { id: true } });
  if (!visible) return { error: "Not found" };
  const blocked = await featureBlockFor(clientAccountId, ["tool:gbp"], "Business Profile");
  if (blocked) return { error: blocked };
  const picked = pickGbpConfigPatch(patch) as Record<string, unknown>;
  const data: Record<string, unknown> = {};
  for (const k of allowed) if (picked[k] !== undefined) data[k] = picked[k];
  // A nullable Json column needs Prisma.JsonNull to clear, not raw null.
  for (const k of ["notifyWhatsapp", "postTopics"]) {
    if (k in data && data[k] === null) data[k] = Prisma.JsonNull;
  }
  const existing = await db.gbpAutomationConfig.findFirst({ where: { clientAccountId } });
  if (!existing) await db.gbpAutomationConfig.create({ data: { clientAccountId } });
  await db.gbpAutomationConfig.update({ where: { clientAccountId }, data });
  return { ok: true };
}
