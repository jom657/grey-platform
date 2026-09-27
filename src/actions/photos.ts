"use server";

import { revalidatePath } from "next/cache";
import type { Prisma } from "@prisma/client";
import prisma from "@/lib/prisma";
import { requireAdminOrManager } from "@/lib/agents/auth";
import { publishPhotoCandidate } from "@/lib/photos/publish";
import {
  getOrCreatePhotoConfig,
  buildConfigPatch,
  geocodeCity,
  getWpCreds,
  parseGeoPoints,
  PhotoConfigError,
  type PhotoConfigInput,
} from "@/lib/photos/config";
import { resolvePhotosFolder } from "@/lib/photos/context";
import { wpTestConnection } from "@/lib/wordpress/client";
import { PHOTO_AUTOMATION_KEY } from "@/lib/photos/constants";

const GBP_PATH = "/tools/gbp";
type ActionResult = { ok: true } | { ok: false; error: string };
const clean = (s: string) => s.replace(/\s*[–—]\s*/g, ", ").trim();

/** Every judged photo for a client (the Photos table in Tools → GBP), newest first. */
export async function listPhotoCandidates(clientAccountId: string) {
  await requireAdminOrManager();
  return prisma.photoCandidate.findMany({ where: { clientAccountId }, orderBy: { createdAt: "desc" }, take: 500 });
}

/** Status strip for Tools → GBP → Photos: enrollment, publish mode, last + next run. */
export async function getPhotoPanelState(clientAccountId: string) {
  await requireAdminOrManager();
  const automation = await prisma.automation.findUnique({
    where: { key: PHOTO_AUTOMATION_KEY },
    select: { id: true, enabled: true, nextRunAt: true },
  });
  const [enrollment, config, run, client] = await Promise.all([
    automation
      ? prisma.automationClient.findUnique({
          where: { automationId_clientAccountId: { automationId: automation.id, clientAccountId } },
          select: { enabled: true },
        })
      : null,
    getOrCreatePhotoConfig(clientAccountId),
    automation
      ? prisma.skillRun.findFirst({
          where: { automationId: automation.id, clientAccountId },
          orderBy: { queuedAt: "desc" },
          select: { queuedAt: true, status: true, output: true, error: true },
        })
      : null,
    prisma.clientAccount.findUnique({ where: { id: clientAccountId }, select: { aiContext: true } }),
  ]);
  const result = (run?.output as { result?: unknown } | null)?.result;
  const text = typeof result === "string" ? result : run?.error ?? "";
  return {
    automation,
    enrolled: enrollment?.enabled ?? false,
    // The Automations fan-out skips clients without AI Context — surface it so the toggle isn't misleading.
    hasContext: !!client?.aiContext?.trim(),
    autoPublish: config.autoPublish,
    lastRun: run ? { at: run.queuedAt, ok: run.status === "COMPLETED", headline: text.split("\n")[0]?.trim() ?? "" } : null,
  };
}

/** Same AutomationClient row the Automations page toggles, so both stay in sync. */
export async function setPhotoEnrollment(clientAccountId: string, enabled: boolean): Promise<ActionResult> {
  await requireAdminOrManager();
  const automation = await prisma.automation.findUnique({ where: { key: PHOTO_AUTOMATION_KEY }, select: { id: true } });
  if (!automation) return { ok: false, error: "Photo Optimization automation isn't set up yet" };
  await prisma.automationClient.upsert({
    where: { automationId_clientAccountId: { automationId: automation.id, clientAccountId } },
    create: { automationId: automation.id, clientAccountId, enabled },
    update: { enabled },
  });
  revalidatePath(GBP_PATH);
  revalidatePath("/automations");
  return { ok: true };
}

export async function approvePhotos(ids: string[]) {
  const { userId } = await requireAdminOrManager();
  const results: { id: string; status: string }[] = [];
  for (const id of ids) {
    const r = await publishPhotoCandidate(id, { userId });
    results.push({ id, status: r.ok ? r.status : `ERROR: ${r.error}` });
  }
  revalidatePath(GBP_PATH);
  return { ok: true as const, results };
}

export async function rejectPhoto(id: string): Promise<ActionResult> {
  const { userId } = await requireAdminOrManager();
  const res = await prisma.photoCandidate.updateMany({
    where: { id, status: "PENDING_APPROVAL" },
    data: { status: "REJECTED_TEAM", decidedByUserId: userId },
  });
  if (res.count !== 1) return { ok: false, error: "Photo is not awaiting approval" };
  revalidatePath(GBP_PATH);
  return { ok: true };
}

export async function retryPhoto(id: string): Promise<ActionResult> {
  const { userId } = await requireAdminOrManager();
  const c = await prisma.photoCandidate.findUnique({ where: { id } });
  if (!c) return { ok: false, error: "Photo not found" };
  if (c.status === "FAILED" && !c.optimizedFileId) {
    // Never got optimized — drop the row so the next run reconsiders the source.
    await prisma.photoCandidate.delete({ where: { id } });
    revalidatePath(GBP_PATH);
    return { ok: true };
  }
  const r = await publishPhotoCandidate(id, { userId });
  revalidatePath(GBP_PATH);
  return r.ok ? { ok: true } : { ok: false, error: r.error };
}

/** Rejected → deleted, so the source photo is a candidate again on the next run. */
export async function restorePhoto(id: string): Promise<ActionResult> {
  await requireAdminOrManager();
  const c = await prisma.photoCandidate.findUnique({ where: { id } });
  if (!c || (c.status !== "REJECTED_AI" && c.status !== "REJECTED_TEAM"))
    return { ok: false, error: "Only rejected photos can be restored" };
  await prisma.photoCandidate.delete({ where: { id } });
  revalidatePath(GBP_PATH);
  return { ok: true };
}

type UsageKey = "servicePage" | "lsa" | "social" | "blogPr" | "linkBuilding";

export async function updatePhoto(
  id: string,
  patch: {
    altText?: string;
    caption?: string;
    keywords?: string;
    notes?: string;
    usage?: Partial<Record<UsageKey, boolean>>;
  }
): Promise<ActionResult> {
  await requireAdminOrManager();
  const c = await prisma.photoCandidate.findUnique({ where: { id } });
  if (!c) return { ok: false, error: "Photo not found" };
  const data: Prisma.PhotoCandidateUpdateInput = {};
  if (patch.altText !== undefined) data.altText = clean(patch.altText);
  if (patch.caption !== undefined) data.caption = clean(patch.caption);
  if (patch.keywords !== undefined) data.keywords = clean(patch.keywords);
  if (patch.notes !== undefined) data.notes = patch.notes.trim() || null;
  if (patch.usage) data.usage = { ...((c.usage as Record<string, boolean> | null) ?? {}), ...patch.usage };
  await prisma.photoCandidate.update({ where: { id }, data });
  revalidatePath(GBP_PATH);
  return { ok: true };
}

export async function getPhotoSettings(clientAccountId: string) {
  await requireAdminOrManager();
  const config = await getOrCreatePhotoConfig(clientAccountId);
  const client = await prisma.clientAccount.findUnique({ where: { id: clientAccountId }, select: { website: true } });
  return {
    autoPublish: config.autoPublish,
    maxPerRun: config.maxPerRun,
    photosFolderId: config.photosFolderId,
    resolvedFolderId: await resolvePhotosFolder(clientAccountId, config).catch(() => null),
    locations: parseGeoPoints(config.geoPoints),
    wpSiteUrl: config.wpSiteUrl,
    wpUsername: config.wpUsername,
    hasWpPassword: !!config.wpAppPasswordEnc,
    wpGalleryPageId: config.wpGalleryPageId,
    websiteSuggestion: client?.website ?? null,
  };
}

export async function updatePhotoSettings(clientAccountId: string, input: PhotoConfigInput): Promise<ActionResult> {
  await requireAdminOrManager();
  try {
    const config = await getOrCreatePhotoConfig(clientAccountId);
    const data = await buildConfigPatch(input, geocodeCity);
    await prisma.photoAutomationConfig.update({ where: { id: config.id }, data });
  } catch (e) {
    if (e instanceof PhotoConfigError) return { ok: false, error: e.message };
    throw e;
  }
  revalidatePath("/automations");
  revalidatePath(GBP_PATH);
  return { ok: true };
}

export async function testPhotoWordPress(
  clientAccountId: string
): Promise<{ ok: true; user: string; pageTitle?: string } | { ok: false; error: string }> {
  await requireAdminOrManager();
  const config = await getOrCreatePhotoConfig(clientAccountId);
  const creds = getWpCreds(config);
  if (!creds) return { ok: false, error: "Save the WordPress URL, username and application password first" };
  return wpTestConnection(creds, config.wpGalleryPageId);
}
