"use server";

import { revalidatePath } from "next/cache";
import prisma from "@/lib/prisma";
import { ServiceCode, OnboardingStepStatus } from "@prisma/client";
import { auth } from "@/lib/auth";
import { requireOnboardingAccess } from "@/lib/role-guards";
import { resolveSteps, type StepDef } from "@/lib/onboarding/catalog";
import { parseServiceCodes } from "@/lib/onboarding/services";
import { logActivity, ActivityTypes } from "@/lib/activity";

// Front-page fields the team's Overview tab renders. Onboarding answers with
// these keys project straight into ProjectOverview.sectionData.frontPage.
const FRONT_PAGE_KEYS = [
  "companyName",
  "website",
  "businessPhone",
  "businessEmail",
  "businessAddress",
  "serviceArea",
  "businessDescription",
] as const;

export interface OnboardingStepView {
  step: StepDef;
  status: OnboardingStepStatus;
  answers: Record<string, unknown>;
}

export interface OnboardingState {
  projectId: string;
  projectName: string;
  services: ServiceCode[];
  steps: OnboardingStepView[];
  progressPct: number;
  completedAt: string | null;
}

function parseAnswers(raw: string | null): Record<string, unknown> {
  if (!raw) return {};
  try {
    const v = JSON.parse(raw);
    return v && typeof v === "object" ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

async function loadServices(projectId: string): Promise<ServiceCode[]> {
  const rows = await prisma.projectService.findMany({
    where: { projectId },
    select: { code: true },
  });
  return rows.map((r) => r.code);
}

// Upsert the per-project onboarding row, stamping startedAt on first touch.
async function ensureOnboarding(projectId: string) {
  const existing = await prisma.projectOnboarding.findUnique({
    where: { projectId },
    select: { id: true, startedAt: true },
  });
  if (existing) {
    if (!existing.startedAt) {
      await prisma.projectOnboarding.update({
        where: { id: existing.id },
        data: { startedAt: new Date() },
      });
    }
    return existing.id;
  }
  const created = await prisma.projectOnboarding.create({
    data: { projectId, startedAt: new Date() },
    select: { id: true },
  });
  return created.id;
}

// Recompute + persist progress = (completed + skipped) / totalSteps.
async function recomputeProgress(onboardingId: string, totalSteps: number) {
  if (totalSteps <= 0) return 0;
  const done = await prisma.onboardingStepState.count({
    where: {
      onboardingId,
      status: { in: [OnboardingStepStatus.COMPLETED, OnboardingStepStatus.SKIPPED] },
    },
  });
  const pct = Math.min(100, Math.round((done / totalSteps) * 100));
  await prisma.projectOnboarding.update({
    where: { id: onboardingId },
    data: { progressPct: pct },
  });
  return pct;
}

export interface OnboardingBanner {
  projectId: string;
  projectName: string;
  progressPct: number;
}

// For the client home: projects whose onboarding is incomplete and that the
// current user is a CLIENT on. Drives the "Resume setup" banner. "Incomplete"
// = the project is still in ONBOARDING status, OR onboarding was started but
// not finished — so skipping out always leaves a visible way back.
export async function getClientOnboardingBanners(): Promise<OnboardingBanner[]> {
  const session = await auth();
  if (!session?.user?.id) return [];

  const projects = await prisma.project.findMany({
    where: {
      clientUsers: { some: { id: session.user.id } },
      OR: [
        { status: "ONBOARDING" },
        { onboarding: { is: { startedAt: { not: null } } } },
      ],
    },
    select: {
      id: true,
      name: true,
      onboarding: { select: { progressPct: true, completedAt: true } },
    },
    orderBy: { createdAt: "desc" },
  });

  return projects
    .filter((p) => !p.onboarding?.completedAt)
    .map((p) => ({
      projectId: p.id,
      projectName: p.name,
      progressPct: p.onboarding?.progressPct ?? 0,
    }));
}

export async function getOnboardingState(projectId: string): Promise<OnboardingState | null> {
  try {
    await requireOnboardingAccess(projectId);
  } catch {
    return null;
  }

  const project = await prisma.project.findUnique({
    where: { id: projectId },
    select: { name: true },
  });
  if (!project) return null;

  const services = await loadServices(projectId);
  const steps = resolveSteps(services);

  const onboardingId = await ensureOnboarding(projectId);
  const states = await prisma.onboardingStepState.findMany({
    where: { onboardingId },
    select: { stepKey: true, status: true, answers: true },
  });
  const byKey = new Map(states.map((s) => [s.stepKey, s]));

  const onboarding = await prisma.projectOnboarding.findUnique({
    where: { id: onboardingId },
    select: { progressPct: true, completedAt: true },
  });

  const stepViews: OnboardingStepView[] = steps.map((step) => {
    const st = byKey.get(step.key);
    return {
      step,
      status: st?.status ?? OnboardingStepStatus.PENDING,
      answers: parseAnswers(st?.answers ?? null),
    };
  });

  return {
    projectId,
    projectName: project.name,
    services,
    steps: stepViews,
    progressPct: onboarding?.progressPct ?? 0,
    completedAt: onboarding?.completedAt?.toISOString() ?? null,
  };
}

// Persist partial answers without changing a step's terminal state. Called
// frequently (debounced) — does NOT revalidate the page.
export async function autosaveStep(
  projectId: string,
  stepKey: string,
  answers: Record<string, unknown>,
): Promise<{ ok: boolean; error?: string }> {
  try {
    await requireOnboardingAccess(projectId);
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Forbidden" };
  }

  const onboardingId = await ensureOnboarding(projectId);
  const existing = await prisma.onboardingStepState.findUnique({
    where: { onboardingId_stepKey: { onboardingId, stepKey } },
    select: { status: true },
  });

  // Don't downgrade a COMPLETED/SKIPPED step; mark fresh edits IN_PROGRESS.
  const nextStatus =
    existing && existing.status !== OnboardingStepStatus.PENDING
      ? existing.status
      : OnboardingStepStatus.IN_PROGRESS;

  await prisma.onboardingStepState.upsert({
    where: { onboardingId_stepKey: { onboardingId, stepKey } },
    create: { onboardingId, stepKey, status: nextStatus, answers: JSON.stringify(answers) },
    update: { status: nextStatus, answers: JSON.stringify(answers) },
  });
  return { ok: true };
}

async function setStepStatus(
  projectId: string,
  stepKey: string,
  status: OnboardingStepStatus,
  answers?: Record<string, unknown>,
): Promise<{ ok: boolean; progressPct?: number; error?: string }> {
  try {
    await requireOnboardingAccess(projectId);
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Forbidden" };
  }

  const services = await loadServices(projectId);
  const totalSteps = resolveSteps(services).length;
  const onboardingId = await ensureOnboarding(projectId);

  await prisma.onboardingStepState.upsert({
    where: { onboardingId_stepKey: { onboardingId, stepKey } },
    create: {
      onboardingId,
      stepKey,
      status,
      ...(answers ? { answers: JSON.stringify(answers) } : {}),
    },
    update: {
      status,
      ...(answers ? { answers: JSON.stringify(answers) } : {}),
    },
  });

  const progressPct = await recomputeProgress(onboardingId, totalSteps);
  revalidatePath(`/projects/${projectId}/onboarding`);
  return { ok: true, progressPct };
}

export async function completeStep(
  projectId: string,
  stepKey: string,
  answers: Record<string, unknown>,
) {
  return setStepStatus(projectId, stepKey, OnboardingStepStatus.COMPLETED, answers);
}

export async function skipStep(projectId: string, stepKey: string) {
  return setStepStatus(projectId, stepKey, OnboardingStepStatus.SKIPPED);
}

// Gather every step's answers into one flat map (later steps win on key clash).
function flattenAnswers(states: { answers: string | null }[]): Record<string, unknown> {
  const flat: Record<string, unknown> = {};
  for (const s of states) Object.assign(flat, parseAnswers(s.answers));
  return flat;
}

// Project finished answers into ProjectOverview so the team's Overview tab
// renders them — frontPage fields + full structured blob under
// sectionData.onboarding. No credential rows written (v1).
async function projectAnswersToOverview(
  projectId: string,
  flat: Record<string, unknown>,
  services: ServiceCode[],
) {
  await prisma.projectOverview.upsert({
    where: { projectId },
    create: { projectId },
    update: {},
  });
  const overview = await prisma.projectOverview.findUnique({
    where: { projectId },
    select: { sectionData: true },
  });

  const current = overview?.sectionData
    ? (JSON.parse(overview.sectionData) as Record<string, unknown>)
    : {};
  const currentFrontPage = (current.frontPage as Record<string, unknown>) ?? {};

  const frontPagePatch: Record<string, unknown> = {};
  for (const key of FRONT_PAGE_KEYS) {
    if (flat[key] !== undefined && flat[key] !== "") frontPagePatch[key] = flat[key];
  }
  if (services.length > 0) frontPagePatch.services = services.join(", ");

  const merged = {
    ...current,
    frontPage: { ...currentFrontPage, ...frontPagePatch },
    onboarding: { answers: flat, services, completedAt: new Date().toISOString() },
  };

  const brandColors = typeof flat.brandColors === "string" ? flat.brandColors : undefined;
  const brandFonts = typeof flat.brandFonts === "string" ? flat.brandFonts : undefined;
  const brandNotes = typeof flat.brandNotes === "string" ? flat.brandNotes : undefined;

  await prisma.projectOverview.update({
    where: { projectId },
    data: {
      sectionData: JSON.stringify(merged),
      ...(brandColors ? { brandColors } : {}),
      ...(brandFonts ? { brandFonts } : {}),
      ...(brandNotes ? { brandNotes } : {}),
    },
  });
}

export async function completeOnboarding(
  projectId: string,
): Promise<{ ok: boolean; error?: string }> {
  let access;
  try {
    access = await requireOnboardingAccess(projectId);
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Forbidden" };
  }

  const services = await loadServices(projectId);
  const onboardingId = await ensureOnboarding(projectId);

  const states = await prisma.onboardingStepState.findMany({
    where: { onboardingId },
    select: { answers: true },
  });
  const flat = flattenAnswers(states);

  await projectAnswersToOverview(projectId, flat, services);

  await prisma.projectOnboarding.update({
    where: { id: onboardingId },
    data: { completedAt: new Date(), progressPct: 100 },
  });

  // Move the project out of ONBOARDING (only if it hasn't already advanced).
  const project = await prisma.project.findUnique({
    where: { id: projectId },
    select: {
      name: true,
      status: true,
      owner: { select: { id: true } },
      members: { select: { id: true } },
    },
  });

  if (project) {
    if (project.status === "ONBOARDING") {
      await prisma.project.update({
        where: { id: projectId },
        data: { status: "IN_PROGRESS" },
      });
    }

    // Notify the team in-app (owner + members, excluding the submitter).
    const recipientIds = new Set<string>();
    recipientIds.add(project.owner.id);
    for (const m of project.members) recipientIds.add(m.id);
    recipientIds.delete(access.userId);

    for (const userId of recipientIds) {
      await prisma.notification.create({
        data: {
          userId,
          type: "PROJECT_UPDATED",
          title: `${project.name}: onboarding complete`,
          message: "The client finished onboarding — review their answers in the project Overview.",
        },
      });
    }
  }

  logActivity({
    projectId,
    userId: access.userId,
    type: ActivityTypes.ONBOARDING_COMPLETED,
    metadata: { services },
  });

  revalidatePath(`/projects/${projectId}/onboarding`);
  revalidatePath(`/projects/${projectId}`);
  revalidatePath("/dashboard");
  return { ok: true };
}

// ---------------------------------------------------------------------------
// In-app service management (Project Settings → Onboarding services)
//
// Replaces the SQL/n8n-only path for setting a project's purchased services.
// Team-only: ADMIN / MANAGER may manage any project; a MEMBER may manage a
// project they own or belong to. CLIENT users are always rejected — clients
// fill in their onboarding answers, they don't pick their own services.
// ---------------------------------------------------------------------------
async function requireServiceManageAccess(
  projectId: string,
): Promise<{ ok: true; userId: string } | { ok: false; error: string }> {
  const session = await auth();
  if (!session?.user?.id) return { ok: false, error: "Unauthorized" };

  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { role: true },
  });
  if (!user || user.role === "CLIENT") return { ok: false, error: "Forbidden" };

  if (user.role === "ADMIN" || user.role === "MANAGER") {
    return { ok: true, userId: session.user.id };
  }

  // MEMBER: must own or belong to the project.
  const member = await prisma.project.findFirst({
    where: {
      id: projectId,
      OR: [
        { ownerId: session.user.id },
        { members: { some: { id: session.user.id } } },
      ],
    },
    select: { id: true },
  });
  if (!member) return { ok: false, error: "Forbidden" };
  return { ok: true, userId: session.user.id };
}

// Read a project's purchased service codes (team-only). Returns null on
// forbidden so the settings panel can hide itself gracefully.
export async function getProjectServices(
  projectId: string,
): Promise<ServiceCode[] | null> {
  const access = await requireServiceManageAccess(projectId);
  if (!access.ok) return null;
  return loadServices(projectId);
}

// Set the full list of a project's services (add missing, remove deselected).
// Idempotent. Recomputes onboarding progress when an onboarding row exists,
// since changing services changes the resolved step count. Never deletes
// already-answered OnboardingStepState rows — orphaned answers are simply not
// surfaced unless the service is re-added.
export async function setProjectServices(
  projectId: string,
  codes: string[],
): Promise<{ ok: boolean; services?: ServiceCode[]; error?: string }> {
  const access = await requireServiceManageAccess(projectId);
  if (!access.ok) return { ok: false, error: access.error };

  const { valid, invalid } = parseServiceCodes(codes);
  if (invalid.length > 0) {
    return { ok: false, error: `Unknown service code(s): ${invalid.join(", ")}` };
  }

  const project = await prisma.project.findUnique({
    where: { id: projectId },
    select: { id: true },
  });
  if (!project) return { ok: false, error: "Project not found" };

  const existing = await loadServices(projectId);
  const target = new Set(valid);
  const toAdd = valid.filter((c) => !existing.includes(c));
  const toRemove = existing.filter((c) => !target.has(c));

  await prisma.$transaction(async (tx) => {
    if (toRemove.length > 0) {
      await tx.projectService.deleteMany({
        where: { projectId, code: { in: toRemove } },
      });
    }
    if (toAdd.length > 0) {
      await tx.projectService.createMany({
        data: toAdd.map((code) => ({ projectId, code })),
        skipDuplicates: true,
      });
    }
  });

  // Keep cached progress honest if onboarding is already underway.
  const onboarding = await prisma.projectOnboarding.findUnique({
    where: { projectId },
    select: { id: true, completedAt: true },
  });
  if (onboarding && !onboarding.completedAt) {
    const totalSteps = resolveSteps(valid).length;
    await recomputeProgress(onboarding.id, totalSteps);
  }

  revalidatePath(`/projects/${projectId}/onboarding`);
  revalidatePath(`/projects/${projectId}/settings`);

  return { ok: true, services: valid };
}
