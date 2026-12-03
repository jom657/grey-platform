"use server";

import { automationFeature } from "@/lib/agencies/constants";
import { clientHasFeature, featureClientWhere } from "@/lib/agencies/features";
import { clientScopeWhere, getAgencyScope } from "@/lib/agencies/scope";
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
import { isMagnetConfigured, magnetQuery } from "@/lib/magnet/db";
import { isGbpConfigured, isGbpSetUp } from "@/lib/gbp/oauth";
import { resolveGbpLinkage, getClientGbpLocationNames } from "@/lib/gbp/linkage";
import { photoSetupChecklist, type PhotoChecklist } from "@/lib/photos/checklist";
import { ACTIVE_RUN_WINDOW_MS, startAutomationForClient } from "@/lib/automations/run-client";
import { findServicesWithAi, parseServiceLines, readServiceList, saveServiceList, servicesFromOnboarding } from "@/lib/clients/service-list";

const GBP_PATH = "/tools/gbp";
const PHOTOS_PATH = "/tools/photos";
/** Every page that shows photo data. */
function revalidatePhotos() {
  revalidatePath(PHOTOS_PATH);
  revalidatePath(GBP_PATH);
}
type ActionResult = { ok: true } | { ok: false; error: string };
const clean = (s: string) => s.replace(/\s*[–—]\s*/g, ", ").trim();

/** Every judged photo for a client (the Photos table in Tools → GBP), newest first. */
export async function listPhotoCandidates(clientAccountId: string) {
  await requireAdminOrManager();
  return prisma.photoCandidate.findMany({ where: { clientAccountId }, orderBy: { createdAt: "desc" }, take: 500 });
}

type RunRow = { queuedAt: Date; status: string; output: unknown; error: string | null };
function runText(run: RunRow): string {
  const result = (run.output as { result?: unknown } | null)?.result;
  return typeof result === "string" ? result : run.error ?? "";
}
/** A run that "completed" but stopped on a setup problem (BLOCKED — …) isn't a success. */
const runOk = (run: RunRow) => run.status === "COMPLETED" && !/^BLOCKED\b/.test(runText(run).trim());
const isRunning = (run: RunRow) =>
  (run.status === "QUEUED" || run.status === "RUNNING") && Date.now() - run.queuedAt.getTime() < ACTIVE_RUN_WINDOW_MS;
function runSummary(run: RunRow) {
  return { at: run.queuedAt, ok: runOk(run), running: isRunning(run), headline: runText(run).split("\n")[0]?.trim() ?? "" };
}

/** Status strip for Tools → Photos: enrollment, publish mode, last + next run. */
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
  return {
    automation,
    enrolled: enrollment?.enabled ?? false,
    // The Automations fan-out skips clients without AI Context — surface it so the toggle isn't misleading.
    hasContext: !!client?.aiContext?.trim(),
    autoPublish: config.autoPublish,
    lastRun: run ? runSummary(run) : null,
  };
}

/** Same AutomationClient row the Automations page toggles, so both stay in sync. */
export async function setPhotoEnrollment(clientAccountId: string, enabled: boolean): Promise<ActionResult> {
  await requireAdminOrManager();
  const automation = await prisma.automation.findUnique({ where: { key: PHOTO_AUTOMATION_KEY }, select: { id: true } });
  if (!automation) return { ok: false, error: "Photo Optimization automation isn't set up yet" };
  if (enabled && !(await clientHasFeature(clientAccountId, automationFeature(PHOTO_AUTOMATION_KEY)))) {
    return { ok: false, error: "Scheduled photo runs aren't turned on for this client's agency." };
  }
  await prisma.automationClient.upsert({
    where: { automationId_clientAccountId: { automationId: automation.id, clientAccountId } },
    create: { automationId: automation.id, clientAccountId, enabled },
    update: { enabled },
  });
  revalidatePhotos();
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
  revalidatePhotos();
  return { ok: true as const, results };
}

export async function rejectPhoto(id: string): Promise<ActionResult> {
  const { userId } = await requireAdminOrManager();
  const res = await prisma.photoCandidate.updateMany({
    where: { id, status: "PENDING_APPROVAL" },
    data: { status: "REJECTED_TEAM", decidedByUserId: userId },
  });
  if (res.count !== 1) return { ok: false, error: "Photo is not awaiting approval" };
  revalidatePhotos();
  return { ok: true };
}

export async function retryPhoto(id: string): Promise<ActionResult> {
  const { userId } = await requireAdminOrManager();
  const c = await prisma.photoCandidate.findUnique({ where: { id } });
  if (!c) return { ok: false, error: "Photo not found" };
  if (c.status === "FAILED" && !c.optimizedFileId) {
    // Never got optimized — drop the row so the next run reconsiders the source.
    await prisma.photoCandidate.delete({ where: { id } });
    revalidatePhotos();
    return { ok: true };
  }
  const r = await publishPhotoCandidate(id, { userId });
  revalidatePhotos();
  return r.ok ? { ok: true } : { ok: false, error: r.error };
}

/** Rejected → deleted, so the source photo is a candidate again on the next run. */
export async function restorePhoto(id: string): Promise<ActionResult> {
  await requireAdminOrManager();
  const c = await prisma.photoCandidate.findUnique({ where: { id } });
  if (!c || (c.status !== "REJECTED_AI" && c.status !== "REJECTED_TEAM"))
    return { ok: false, error: "Only rejected photos can be restored" };
  await prisma.photoCandidate.delete({ where: { id } });
  revalidatePhotos();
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
  revalidatePhotos();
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
  revalidatePhotos();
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

export type PhotoRunSummary = { at: Date; ok: boolean; running: boolean; headline: string };
export type PhotoClientRow = {
  id: string;
  businessName: string;
  enrolled: boolean;
  checklist: PhotoChecklist;
  lastRun: PhotoRunSummary | null;
  pending: number;
};

const CHECKLIST_CLIENT_SELECT = {
  aiContext: true,
  brain: true,
  serviceArea: true,
  address: true,
  clientDrive: true,
  project: { select: { id: true, googleDriveFolderId: true } },
  photoAutomationConfig: {
    select: { geoPoints: true, photosFolderId: true, wpSiteUrl: true, wpUsername: true, wpAppPasswordEnc: true },
  },
} as const;

type ChecklistClient = {
  aiContext: string | null;
  brain: unknown;
  serviceArea: string | null;
  address: string | null;
  clientDrive: string | null;
  project: { id: string; googleDriveFolderId: string | null } | null;
  photoAutomationConfig: {
    geoPoints: unknown;
    photosFolderId: string | null;
    wpSiteUrl: string | null;
    wpUsername: string | null;
    wpAppPasswordEnc: string | null;
  } | null;
};

function checklistFor(c: ChecklistClient, gbpLinked: boolean | null, onboardingServices?: number): PhotoChecklist {
  const cfg = c.photoAutomationConfig;
  return photoSetupChecklist({
    aiContext: c.aiContext,
    serviceList: readServiceList(c),
    onboardingServices,
    serviceArea: c.serviceArea,
    address: c.address,
    geoPoints: cfg?.geoPoints ?? [],
    photosFolderId: cfg?.photosFolderId ?? null,
    projectDriveFolderId: c.project?.googleDriveFolderId ?? null,
    clientDrive: c.clientDrive,
    gbpLinked,
    wpConfigured: !!cfg && !!getWpCreds(cfg),
  });
}

/** Tools → Photos overview: one row per active client (magnet client_status), batched. */
export async function listPhotoClients(): Promise<{ automationId: string | null; rows: PhotoClientRow[] }> {
  await requireAdminOrManager();
  const automation = await prisma.automation.findUnique({ where: { key: PHOTO_AUTOMATION_KEY }, select: { id: true } });
  const [clients, enrollments, pendingGroups, runs, linkage, activeMagnet] = await Promise.all([
    prisma.clientAccount.findMany({
      where: { status: "ACTIVE", ...clientScopeWhere(await getAgencyScope()), ...featureClientWhere("tool:photos") },
      select: { id: true, businessName: true, magnetClientId: true, ...CHECKLIST_CLIENT_SELECT },
      orderBy: { businessName: "asc" },
    }),
    automation
      ? prisma.automationClient.findMany({ where: { automationId: automation.id }, select: { clientAccountId: true, enabled: true } })
      : [],
    prisma.photoCandidate.groupBy({
      by: ["clientAccountId", "status"],
      where: { status: "PENDING_APPROVAL" },
      _count: { _all: true },
    }),
    automation
      ? prisma.skillRun.findMany({
          where: { automationId: automation.id },
          orderBy: { queuedAt: "desc" },
          distinct: ["clientAccountId"],
          select: { clientAccountId: true, queuedAt: true, status: true, output: true, error: true },
        })
      : [],
    isGbpSetUp() ? resolveGbpLinkage().catch(() => null) : null,
    isMagnetConfigured()
      ? magnetQuery<{ id: number }>("SELECT id FROM clients WHERE client_status IS DISTINCT FROM false").then(
          (r) => new Set(r.map((x) => x.id))
        )
      : null,
  ]);

  const enrolled = new Set(enrollments.filter((e) => e.enabled).map((e) => e.clientAccountId));
  const pending = new Map<string, number>();
  for (const g of pendingGroups) {
    if (g.status === "PENDING_APPROVAL") pending.set(g.clientAccountId, g._count._all);
  }
  const lastRun = new Map(
    runs.filter((r) => r.clientAccountId).map((r) => [r.clientAccountId as string, runSummary(r)] as const)
  );

  // Active clients only, same rule as LSA / GBP: magnet client_status active and
  // linked to magnet. Hub-ACTIVE alone counts only when magnet isn't configured.
  const rows = clients
    .filter((c) => activeMagnet == null || (c.magnetClientId != null && activeMagnet.has(c.magnetClientId)))
    .map((c) => ({
      id: c.id,
      businessName: c.businessName,
      enrolled: enrolled.has(c.id),
      checklist: checklistFor(c, linkage ? (linkage.locationsByClient.get(c.id)?.length ?? 0) > 0 : null),
      lastRun: lastRun.get(c.id) ?? null,
      pending: pending.get(c.id) ?? 0,
    }));
  return { automationId: automation?.id ?? null, rows };
}

/** Same checklist for one client (detail view). */
export async function getPhotoClientChecklist(clientAccountId: string): Promise<PhotoChecklist> {
  await requireAdminOrManager();
  const c = await prisma.clientAccount.findUniqueOrThrow({ where: { id: clientAccountId }, select: CHECKLIST_CLIENT_SELECT });
  const gbpLinked = (await isGbpConfigured({ clientAccountId }))
    ? await getClientGbpLocationNames(clientAccountId)
        .then((n) => n.length > 0)
        .catch(() => null)
    : null;
  const onboarding = readServiceList(c).length ? undefined : (await servicesFromOnboarding(c.project?.id)).length;
  return checklistFor(c, gbpLinked, onboarding);
}

/** The client's last 10 photo runs, newest first, with the full result text. */
export async function listPhotoRuns(clientAccountId: string) {
  await requireAdminOrManager();
  const automation = await prisma.automation.findUnique({ where: { key: PHOTO_AUTOMATION_KEY }, select: { id: true } });
  if (!automation) return [];
  const runs = await prisma.skillRun.findMany({
    where: { automationId: automation.id, clientAccountId },
    orderBy: { queuedAt: "desc" },
    take: 10,
    select: { id: true, queuedAt: true, status: true, output: true, error: true, durationMs: true },
  });
  return runs.map((r) => ({
    id: r.id,
    at: r.queuedAt,
    status: r.status as string,
    ok: runOk(r),
    running: isRunning(r),
    text: runText(r),
    durationMs: r.durationMs,
  }));
}

/**
 * Run now for one client: starts the run and returns at once. A photo run takes
 * 5 to 15 minutes, far longer than an HTTP request can stay open, so the page
 * polls the run history instead of waiting. Same path as the Automations page
 * (respects auto-publish). One run per client at a time.
 */
export async function startPhotoRun(clientAccountId: string): Promise<{ ok: boolean; message: string }> {
  await requireAdminOrManager();
  const automation = await prisma.automation.findUnique({ where: { key: PHOTO_AUTOMATION_KEY }, select: { id: true } });
  if (!automation) return { ok: false, message: "The Photo Optimization automation isn't set up yet." };
  const res = await startAutomationForClient(automation.id, clientAccountId, { feature: "tool:photos" });
  return res.ok ? { ok: true, message: "Run started. It usually takes 5 to 15 minutes; this page updates when it's done." } : res;
}

/** The client's "Services we perform" list (AI Context) for the Tools → Photos notice. */
export async function getClientServiceList(clientAccountId: string) {
  await requireAdminOrManager();
  const c = await prisma.clientAccount.findUniqueOrThrow({ where: { id: clientAccountId }, select: { brain: true, aiContext: true } });
  return readServiceList(c);
}

/** Find with AI: onboarding form → website → AI. Saves to AI Context once. */
export async function findClientServicesWithAi(
  clientAccountId: string
): Promise<{ ok: true; services: string[]; source: string } | { ok: false; error: string }> {
  await requireAdminOrManager();
  try {
    const r = await findServicesWithAi(clientAccountId);
    revalidatePhotos();
    return { ok: true, ...r };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/** Typed by the team: one service per line (commas also work). */
export async function saveClientServiceList(
  clientAccountId: string,
  text: string
): Promise<{ ok: true; services: string[] } | { ok: false; error: string }> {
  await requireAdminOrManager();
  if (parseServiceLines(text).length === 0) return { ok: false, error: "Enter at least one service, one per line." };
  const services = await saveServiceList(clientAccountId, parseServiceLines(text), "manual");
  revalidatePhotos();
  return { ok: true, services };
}

/** Services + locations for the Approve anyway dialog. */
export async function getPhotoOverrideOptions(clientAccountId: string) {
  await requireAdminOrManager();
  const { overrideOptions } = await import("@/lib/photos/override");
  return overrideOptions(clientAccountId);
}

/** Team overrides a reject: process the photo like a pick, then publish it. */
export async function approvePhotoAnyway(
  id: string,
  input: { service: string; city: string; altText: string; caption: string; keywords: string }
): Promise<{ ok: true; status: string } | { ok: false; error: string }> {
  const { userId } = await requireAdminOrManager();
  const { approveRejectedPhoto } = await import("@/lib/photos/override");
  const { PhotoSubmitError } = await import("@/lib/photos/submit");
  try {
    const res = await approveRejectedPhoto(id, input, userId);
    revalidatePhotos();
    return res.ok ? { ok: true, status: res.status } : { ok: false, error: res.error };
  } catch (e) {
    revalidatePhotos();
    if (e instanceof PhotoSubmitError) return { ok: false, error: e.message };
    console.error("[photos] approve anyway failed", id, e);
    return { ok: false, error: "Couldn't process this photo. Try again." };
  }
}
