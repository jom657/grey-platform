"use server";

import { revalidatePath } from "next/cache";
import prisma from "@/lib/prisma";
import { withoutAgencyUsers } from "@/lib/notifications/team-recipients";
import { ServiceCode, OnboardingStepStatus, BillingStatus } from "@prisma/client";
import { auth } from "@/lib/auth";
import { requireOnboardingAccess } from "@/lib/role-guards";
import {
  resolveSteps,
  resolveRetiredAnsweredSteps,
  type RetiredAnsweredStep,
  type StepDef,
  SERVICE_META,
  SERVICE_ORDER,
  type BillingCadence,
  type ServiceSelection,
  getPackages,
  findPackage,
  resolvePackageLabel,
  formatServicePrice,
  offeringCadence,
  isInternalService,
} from "@/lib/onboarding/catalog";
import { loadCatalog, loadFullCatalog } from "@/lib/onboarding/load-catalog";
import { parseServiceCodes, parseServiceSelections } from "@/lib/onboarding/services";
import { logActivity, ActivityTypes } from "@/lib/activity";
import { enqueueProvisioning } from "@/lib/provisioning/queue";
import { provisionProject } from "@/lib/provisioning/provision";
import { sectionServiceToProvision } from "@/lib/provisioning/section-complete";
import { upsertClientAccountForProject } from "@/lib/clients/upsert";

// Front-page fields the team's Overview tab renders. Onboarding answers with
// these keys project straight into ProjectOverview.sectionData.frontPage.
const FRONT_PAGE_KEYS = [
  // Business basics
  "companyName",
  "clientName",
  "website",
  "businessPhone",
  "businessEmail",
  "businessAddress",
  "serviceArea",
  "businessDescription",
  // Goals
  "primaryGoal",
  "targetAudience",
  "competitors",
  // Brand & voice
  "logo",
  "brandColors",
  "brandFonts",
  "toneOfVoice",
  "brandNotes",
] as const;

export interface OnboardingStepView {
  step: StepDef;
  status: OnboardingStepStatus;
  answers: Record<string, unknown>;
}

export interface OnboardingState {
  projectId: string;
  projectName: string;
  services: ServiceSelection[];
  steps: OnboardingStepView[];
  /** Answered fields whose form/question was later retired — shown read-only. */
  retiredAnswered: RetiredAnsweredStep[];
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

// Services are owned by the ClientAccount (the root aggregate). Resolve a
// project's client so the service read/write helpers below can stay
// project-facing. Returns null for INTERNAL projects (no client → no services).
async function resolveClientAccountId(projectId: string): Promise<string | null> {
  const project = await prisma.project.findUnique({
    where: { id: projectId },
    select: { clientAccountId: true },
  });
  return project?.clientAccountId ?? null;
}

async function loadServices(projectId: string): Promise<ServiceSelection[]> {
  const clientAccountId = await resolveClientAccountId(projectId);
  if (!clientAccountId) return [];
  const catalog = await loadCatalog();
  const rows = await prisma.clientService.findMany({
    where: { clientAccountId },
    select: { code: true, packageKey: true },
  });
  // À-la-carte: a client holds many offerings per group. Return them all,
  // ordered by group (SERVICE_ORDER) then catalog offering order.
  return rows
    .map((r) => ({ code: r.code, packageKey: r.packageKey }))
    .sort((a, b) => {
      const g = SERVICE_ORDER.indexOf(a.code) - SERVICE_ORDER.indexOf(b.code);
      if (g !== 0) return g;
      const order = getPackages(catalog, a.code).map((p) => p.key);
      return order.indexOf(a.packageKey ?? "") - order.indexOf(b.packageKey ?? "");
    });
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

// Recompute + persist progress = completed / totalSteps. Skipped steps do NOT
// count as progress — skipping all steps must never read as 100% done.
async function recomputeProgress(onboardingId: string, totalSteps: number) {
  if (totalSteps <= 0) return 0;
  const completed = await prisma.onboardingStepState.count({
    where: { onboardingId, status: OnboardingStepStatus.COMPLETED },
  });
  const pct = Math.min(100, Math.round((completed / totalSteps) * 100));
  await prisma.projectOnboarding.update({
    where: { id: onboardingId },
    data: { progressPct: pct },
  });
  return pct;
}

// Per-project onboarding tallies. "Addressed" = COMPLETED or SKIPPED (the client
// consciously dealt with the step); untouched steps (no state / PENDING /
// IN_PROGRESS) are what keeps the first-run banner alive. Orphaned states for
// services that were since removed are ignored.
export interface OnboardingCounts {
  total: number;
  completed: number;
  skipped: number;
  pending: number; // untouched — never seen/decided
  completedAt: string | null;
}

async function computeOnboardingCounts(projectId: string): Promise<OnboardingCounts> {
  const services = await loadServices(projectId);
  const steps = resolveSteps(await loadCatalog(), services);
  const total = steps.length;

  const onboarding = await prisma.projectOnboarding.findUnique({
    where: { projectId },
    select: { id: true, completedAt: true },
  });
  if (!onboarding) {
    return { total, completed: 0, skipped: 0, pending: total, completedAt: null };
  }

  const resolvedKeys = new Set(steps.map((s) => s.key));
  const states = await prisma.onboardingStepState.findMany({
    where: { onboardingId: onboarding.id },
    select: { stepKey: true, status: true },
  });

  let completed = 0;
  let skipped = 0;
  for (const s of states) {
    if (!resolvedKeys.has(s.stepKey)) continue; // service removed since
    if (s.status === OnboardingStepStatus.COMPLETED) completed++;
    else if (s.status === OnboardingStepStatus.SKIPPED) skipped++;
  }
  const pending = Math.max(0, total - completed - skipped);
  return {
    total,
    completed,
    skipped,
    pending,
    completedAt: onboarding.completedAt?.toISOString() ?? null,
  };
}

export interface OnboardingBanner {
  projectId: string;
  projectName: string;
  progressPct: number;
}

// For the client home: the loud "Start/Resume setup" banner. It is a first-run
// nudge only — it shows while the client still has UNTOUCHED steps (pending > 0).
// Once they've addressed every step (filled or consciously skipped), the banner
// retires so they aren't nagged about steps they chose to skip. The quiet "Your
// setup" card on /plan (with a skipped badge) is the durable way back after that.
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
    select: { id: true, name: true },
    orderBy: { createdAt: "desc" },
  });

  const banners: OnboardingBanner[] = [];
  for (const p of projects) {
    const counts = await computeOnboardingCounts(p.id);
    // Grandfathering: a client who already finished is never re-nudged, even if
    // forms/questions were added to their services afterward — those apply only
    // to clients who onboard after the change. (Admins can re-open a specific
    // client manually.) Without this, a newly-added step would push pending > 0
    // and resurrect the banner for a completed client.
    if (counts.completedAt) continue;
    if (counts.pending <= 0) continue; // every step addressed → no nag
    banners.push({
      projectId: p.id,
      projectName: p.name,
      progressPct: counts.total ? Math.round((counts.completed / counts.total) * 100) : 0,
    });
  }
  return banners;
}

// Client-accessible onboarding summary for the persistent "Your setup" card on
// /plan. Returns null on forbidden so the card hides itself.
export async function getOnboardingSummary(
  projectId: string,
): Promise<OnboardingCounts | null> {
  try {
    await requireOnboardingAccess(projectId);
  } catch {
    return null;
  }
  return computeOnboardingCounts(projectId);
}

// Save edits made from the project "Forms" tab (the structured view/edit of the
// onboarding answers). Any project member (team or linked client) may edit.
// A step that now holds a value is marked COMPLETED; empty steps keep their
// existing status (no silent downgrade). Re-syncs into the team's Overview but
// does NOT notify — this is an edit, not a first completion.
export async function saveProjectForms(
  projectId: string,
  answersByKey: Record<string, Record<string, unknown>>,
): Promise<{ ok: boolean; error?: string }> {
  try {
    await requireOnboardingAccess(projectId);
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Forbidden" };
  }

  const services = await loadServices(projectId);
  const steps = resolveSteps(await loadCatalog(), services);
  const stepByKey = new Map(steps.map((s) => [s.key, s]));
  const onboardingId = await ensureOnboarding(projectId);

  const existing = await prisma.onboardingStepState.findMany({
    where: { onboardingId },
    select: { stepKey: true, status: true },
  });
  const statusByKey = new Map(existing.map((s) => [s.stepKey, s.status]));

  const hasValue = (ans: Record<string, unknown>) =>
    Object.values(ans).some(
      (v) =>
        v !== undefined &&
        v !== null &&
        v !== "" &&
        !(Array.isArray(v) && v.length === 0),
    );

  const ops = Object.entries(answersByKey)
    .filter(([stepKey]) => stepByKey.has(stepKey))
    .map(([stepKey, ans]) => {
      const status = hasValue(ans)
        ? OnboardingStepStatus.COMPLETED
        : statusByKey.get(stepKey) ?? OnboardingStepStatus.PENDING;
      return prisma.onboardingStepState.upsert({
        where: { onboardingId_stepKey: { onboardingId, stepKey } },
        create: { onboardingId, stepKey, status, answers: JSON.stringify(ans) },
        update: { status, answers: JSON.stringify(ans) },
      });
    });
  if (ops.length > 0) await prisma.$transaction(ops);

  await recomputeProgress(onboardingId, steps.length);

  // Keep the team's Overview tab in sync with the edit (no notification).
  const allStates = await prisma.onboardingStepState.findMany({
    where: { onboardingId },
    select: { stepKey: true, status: true, answers: true },
  });
  const flat = flattenAnswers(allStates);
  const skippedTitles = allStates
    .filter((s) => s.status === OnboardingStepStatus.SKIPPED && stepByKey.has(s.stepKey))
    .map((s) => stepByKey.get(s.stepKey)!.title);
  await projectAnswersToOverview(projectId, flat, services, skippedTitles);

  // Mirror the client identity/contact fields into the central ClientAccount.
  try {
    await upsertClientAccountForProject(projectId, { frontPage: flat });
  } catch (err) {
    console.error("[clients] ClientAccount sync from forms failed:", (err as Error).message);
  }

  revalidatePath(`/projects/${projectId}`);
  revalidatePath(`/projects/${projectId}/onboarding`);
  revalidatePath("/dashboard");
  return { ok: true };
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
  const steps = resolveSteps(await loadCatalog(), services);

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

  // Pre-fill fields already captured at payment (pushed by n8n into
  // ProjectOverview.frontPage) so the client never re-enters business name,
  // contact name, phone, email, etc. Only seeds fields the client hasn't
  // answered yet — saved answers always win. Keys match by design (the
  // business-basics field keys are the FRONT_PAGE_FIELDS keys).
  const overviewRow = await prisma.projectOverview.findUnique({
    where: { projectId },
    select: { sectionData: true },
  });
  let frontPage: Record<string, unknown> = {};
  if (overviewRow?.sectionData) {
    try {
      const parsed = JSON.parse(overviewRow.sectionData) as Record<string, unknown>;
      frontPage = (parsed.frontPage as Record<string, unknown>) ?? {};
    } catch {
      frontPage = {};
    }
  }
  const seedIsEmpty = (v: unknown) =>
    v === undefined || v === null || v === "" || (Array.isArray(v) && v.length === 0);

  const stepViews: OnboardingStepView[] = steps.map((step) => {
    const st = byKey.get(step.key);
    const answers = parseAnswers(st?.answers ?? null);
    for (const f of step.fields) {
      if (seedIsEmpty(answers[f.key]) && !seedIsEmpty(frontPage[f.key])) {
        answers[f.key] = frontPage[f.key];
      }
    }
    return {
      step,
      status: st?.status ?? OnboardingStepStatus.PENDING,
      answers,
    };
  });

  // Surface any answered field whose form/question was later retired, read-only.
  // Uses the raw stored answers (not the front-page seeds) diffed against the
  // active resolved steps; retired defs resolve from the retired-inclusive catalog.
  const storedAnswersByStep: Record<string, Record<string, unknown>> = {};
  for (const s of states) storedAnswersByStep[s.stepKey] = parseAnswers(s.answers);
  const retiredAnswered = resolveRetiredAnsweredSteps(steps, await loadFullCatalog(), storedAnswersByStep);

  return {
    projectId,
    projectName: project.name,
    services,
    steps: stepViews,
    retiredAnswered,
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
  const totalSteps = resolveSteps(await loadCatalog(), services).length;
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

  // If this made a *service* section fully addressed (all steps completed or
  // skipped), provision that service now — no need to wait for Finish setup.
  // Fire-and-forget; provisioning never blocks or fails the client's save.
  if (status === OnboardingStepStatus.COMPLETED || status === OnboardingStepStatus.SKIPPED) {
    try {
      const states = await prisma.onboardingStepState.findMany({
        where: { onboardingId },
        select: { stepKey: true, status: true },
      });
      const terminal = new Set(
        states
          .filter(
            (s) =>
              s.status === OnboardingStepStatus.COMPLETED ||
              s.status === OnboardingStepStatus.SKIPPED,
          )
          .map((s) => s.stepKey),
      );
      const code = sectionServiceToProvision(await loadCatalog(), stepKey, services, (k) => terminal.has(k));
      if (code) void enqueueProvisioning(projectId, [code as ServiceCode]);
    } catch (err) {
      console.error("[provisioning] section-complete check failed:", (err as Error).message);
    }
  }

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
  services: ServiceSelection[],
  skippedTitles: string[],
) {
  // Render the specific offering the client bought ("Foundation Package"), not
  // the bare group code ("PACKAGES"). Falls back to the group label for legacy
  // keyless rows.
  const catalog = await loadFullCatalog();
  const serviceLabels = services.map(
    (s) => resolvePackageLabel(catalog, s.code, s.packageKey) ?? SERVICE_META[s.code as ServiceCode].label,
  );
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
  if (serviceLabels.length > 0) frontPagePatch.services = serviceLabels.join(", ");

  const merged = {
    ...current,
    frontPage: { ...currentFrontPage, ...frontPagePatch },
    onboarding: {
      answers: flat,
      services: services.map((s) => s.code),
      serviceLabels,
      skippedSteps: skippedTitles,
      completedAt: new Date().toISOString(),
    },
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
  const steps = resolveSteps(await loadCatalog(), services);
  const totalSteps = steps.length;
  const onboardingId = await ensureOnboarding(projectId);

  const states = await prisma.onboardingStepState.findMany({
    where: { onboardingId },
    select: { stepKey: true, status: true, answers: true },
  });
  const flat = flattenAnswers(states);

  // Finishing means "I'm done" — any resolved step the client never marked
  // COMPLETED is recorded as SKIPPED so nothing is left dangling as untouched.
  // This is what lets the first-run banner retire after Finish (pending → 0)
  // while the /plan "Your setup" card still shows the skipped count.
  const statusByKey = new Map(states.map((s) => [s.stepKey, s.status]));
  const toSkip = steps.filter(
    (s) => statusByKey.get(s.key) !== OnboardingStepStatus.COMPLETED,
  );
  if (toSkip.length > 0) {
    await prisma.$transaction(
      toSkip.map((s) =>
        prisma.onboardingStepState.upsert({
          where: { onboardingId_stepKey: { onboardingId, stepKey: s.key } },
          create: { onboardingId, stepKey: s.key, status: OnboardingStepStatus.SKIPPED },
          update: { status: OnboardingStepStatus.SKIPPED },
        }),
      ),
    );
  }

  const completedCount = steps.length - toSkip.length;
  const skippedTitles = toSkip.map((s) => s.title);

  await projectAnswersToOverview(projectId, flat, services, skippedTitles);

  // Centralize the client into the canonical ClientAccount hub (shared by
  // Projects + Analytics) and push it down to the magnet warehouse so
  // analytics can resolve it. Never blocks onboarding completion.
  try {
    await upsertClientAccountForProject(projectId, { frontPage: flat });
  } catch (err) {
    console.error(
      "[clients] ClientAccount upsert on onboarding complete failed:",
      (err as Error).message,
    );
  }

  await prisma.projectOnboarding.update({
    where: { id: onboardingId },
    data: {
      completedAt: new Date(),
      // Honest progress — completed steps only, never a flat 100% on skips.
      progressPct: totalSteps ? Math.round((completedCount / totalSteps) * 100) : 0,
    },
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

    const skippedNote =
      skippedTitles.length > 0
        ? ` ${skippedTitles.length} step${skippedTitles.length === 1 ? "" : "s"} skipped: ${skippedTitles.join(", ")}.`
        : "";
    for (const userId of await withoutAgencyUsers([...recipientIds])) {
      await prisma.notification.create({
        data: {
          userId,
          type: "PROJECT_UPDATED",
          title: `${project.name}: onboarding complete`,
          message: `The client finished onboarding — review their answers in the project Overview.${skippedNote}`,
        },
      });
    }
  }

  logActivity({
    projectId,
    userId: access.userId,
    type: ActivityTypes.ONBOARDING_COMPLETED,
    metadata: { services, skipped: skippedTitles },
  });

  revalidatePath(`/projects/${projectId}/onboarding`);
  revalidatePath(`/projects/${projectId}`);
  revalidatePath("/dashboard");

  // Auto-provision boards + Drive folders for any not-yet-provisioned service
  // packages. Backgrounded — never blocks or fails the client's completion.
  void enqueueProvisioning(projectId);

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
  return (await loadServices(projectId)).map((s) => s.code as ServiceCode);
}

// Team-only manual provisioning: create the boards + Drive folders mapped to a
// service (Service Setup) NOW, so the team can start work without waiting for
// the client to finish onboarding. Deliberately does NOT touch onboarding state
// — the client still sees setup as unfinished and goes through it normally. Runs
// synchronously (bypasses the BullMQ queue) so the caller gets an immediate
// summary of what was created. Idempotent via ClientService.provisionedAt +
// board-name dedup, so re-clicking after auto-provision is a no-op.
export async function provisionServiceBoardsNow(
  projectId: string,
  code: string,
): Promise<
  | { ok: true; boardsCreated: number; drivesCopied: number; skipped: string[]; errors: string[] }
  | { ok: false; error: string }
> {
  const access = await requireServiceManageAccess(projectId);
  if (!access.ok) return { ok: false, error: access.error };

  const normalized = code.trim().toUpperCase();
  if (!(Object.values(ServiceCode) as string[]).includes(normalized)) {
    return { ok: false, error: "Unknown service" };
  }

  const summary = await provisionProject(projectId, { codes: [normalized as ServiceCode] });

  logActivity({
    projectId,
    userId: access.userId,
    type: ActivityTypes.SERVICE_PROVISIONED,
    metadata: {
      code: normalized,
      boardsCreated: summary.boardsCreated,
      drivesCopied: summary.drivesCopied,
      skipped: summary.skipped,
      errors: summary.errors,
      manual: true,
    },
  });

  revalidatePath(`/projects/${projectId}`);
  return {
    ok: true,
    boardsCreated: summary.boardsCreated,
    drivesCopied: summary.drivesCopied,
    skipped: summary.skipped,
    errors: summary.errors,
  };
}

// Offering identity for diffing — a client holds a SET of (code, packageKey).
function offeringId(code: string, packageKey: string | null): string {
  return `${code}::${packageKey ?? ""}`;
}

// Set the full list of a project's OFFERINGS (add missing, remove deselected).
// À-la-carte: each selection is a (code, packageKey) pair. Idempotent.
// Recomputes onboarding progress when underway. Never deletes already-answered
// OnboardingStepState rows — orphaned answers resurface if the offering is
// re-added (answers are keyed by stepKey, not by service).
export async function setProjectServices(
  projectId: string,
  selections: { code: string; packageKey: string | null }[],
): Promise<{ ok: boolean; services?: ServiceSelection[]; error?: string }> {
  const access = await requireServiceManageAccess(projectId);
  if (!access.ok) return { ok: false, error: access.error };

  const { valid, invalid } = parseServiceSelections(await loadCatalog(), selections);
  if (invalid.length > 0) {
    return { ok: false, error: `Unknown service/package: ${invalid.join(", ")}` };
  }

  const clientAccountId = await resolveClientAccountId(projectId);
  if (!clientAccountId) {
    return {
      ok: false,
      error: "This project has no linked client — services are managed on the client.",
    };
  }

  const existing = await loadServices(projectId);
  const targetIds = new Set(valid.map((s) => offeringId(s.code, s.packageKey)));
  const existingIds = new Set(existing.map((s) => offeringId(s.code, s.packageKey)));
  const toAdd = valid.filter((s) => !existingIds.has(offeringId(s.code, s.packageKey)));
  const toRemove = existing.filter((s) => !targetIds.has(offeringId(s.code, s.packageKey)));

  await prisma.$transaction(async (tx) => {
    for (const s of toRemove) {
      await tx.clientService.deleteMany({
        where: { clientAccountId, code: s.code as ServiceCode, packageKey: s.packageKey },
      });
    }
    if (toAdd.length > 0) {
      await tx.clientService.createMany({
        data: toAdd.map((s) => ({ clientAccountId, code: s.code as ServiceCode, packageKey: s.packageKey })),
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
    const totalSteps = resolveSteps(await loadCatalog(), valid).length;
    await recomputeProgress(onboarding.id, totalSteps);
  }

  revalidatePath(`/projects/${projectId}/onboarding`);
  revalidatePath(`/projects/${projectId}/settings`);

  return { ok: true, services: valid };
}

// ---------------------------------------------------------------------------
// Service plan details (billing status + cadence + last-paid)
//
// Cadence is fixed per service (from SERVICE_META) and never stored. The client
// sees a read-only "Your plan" card and can self-add a service (→ PENDING). The
// team manages status + last-paid on the Project Settings picker.
// ---------------------------------------------------------------------------
export interface ServicePlanItem {
  code: ServiceCode;
  packageKey: string | null;
  /** The group label (e.g. "SEO", "Paid Ads"). */
  groupLabel: string;
  /** The offering label (e.g. "Local SEO", "Facebook Ads"). Falls back to the
   *  group label for legacy keyless rows. */
  label: string;
  cadence: BillingCadence;
  billingStatus: BillingStatus;
  lastPaidAt: string | null;
  requestedByClient: boolean;
  priceDisplay: string; // "" when the offering has no price
  /** The offering was retired from the catalog but the client still holds it —
   *  kept as billing history and flagged so the UI can mark it "Retired". */
  retired: boolean;
}

// Load a project's OFFERINGS with billing details, one item per offering, in
// stable group + offering order. Includes CANCELED rows (callers filter).
// Display resolves off the retired-inclusive catalog so a retired-but-held
// offering still shows its real name/price; `retired` is set when the offering
// no longer exists in the ACTIVE catalog.
async function loadServiceDetails(projectId: string): Promise<ServicePlanItem[]> {
  const clientAccountId = await resolveClientAccountId(projectId);
  if (!clientAccountId) return [];
  const [activeCatalog, catalog] = await Promise.all([loadCatalog(), loadFullCatalog()]);
  const rows = await prisma.clientService.findMany({
    where: { clientAccountId },
    select: {
      code: true,
      billingStatus: true,
      lastPaidAt: true,
      requestedByClient: true,
      packageKey: true,
    },
  });
  const ordered = rows.sort((a, b) => {
    const g = SERVICE_ORDER.indexOf(a.code) - SERVICE_ORDER.indexOf(b.code);
    if (g !== 0) return g;
    const order = getPackages(catalog, a.code).map((p) => p.key);
    return order.indexOf(a.packageKey ?? "") - order.indexOf(b.packageKey ?? "");
  });
  return ordered.map((r) => ({
    code: r.code,
    packageKey: r.packageKey,
    groupLabel: SERVICE_META[r.code].label,
    label: resolvePackageLabel(catalog, r.code, r.packageKey) ?? SERVICE_META[r.code].label,
    cadence: offeringCadence(catalog, r.code, r.packageKey),
    billingStatus: r.billingStatus,
    lastPaidAt: r.lastPaidAt?.toISOString() ?? null,
    requestedByClient: r.requestedByClient,
    priceDisplay: formatServicePrice(catalog, r.code, r.packageKey),
    retired: r.packageKey != null && !findPackage(activeCatalog, r.code, r.packageKey),
  }));
}

// Notify a project's team (owner + members, minus one user) in-app.
async function notifyProjectTeam(
  projectId: string,
  excludeUserId: string,
  title: string,
  message: string,
) {
  const project = await prisma.project.findUnique({
    where: { id: projectId },
    select: { owner: { select: { id: true } }, members: { select: { id: true } } },
  });
  if (!project) return;
  const ids = new Set<string>();
  ids.add(project.owner.id);
  for (const m of project.members) ids.add(m.id);
  ids.delete(excludeUserId);
  for (const userId of await withoutAgencyUsers([...ids])) {
    await prisma.notification.create({
      data: { userId, type: "PROJECT_UPDATED", title, message },
    });
  }
}

// Client-facing: read the plan for a project (CLIENT must be linked; team
// allowed too). Returns null on forbidden so the card hides itself gracefully.
export async function getClientPlan(projectId: string): Promise<ServicePlanItem[] | null> {
  try {
    await requireOnboardingAccess(projectId);
  } catch {
    return null;
  }
  return loadServiceDetails(projectId);
}

// Team-facing read with billing details, for the Project Settings picker.
export async function getProjectServiceDetails(
  projectId: string,
): Promise<ServicePlanItem[] | null> {
  const access = await requireServiceManageAccess(projectId);
  if (!access.ok) return null;
  return loadServiceDetails(projectId);
}

// Client self-serve "Add a service". Records the service as PENDING (awaiting
// payment — Stripe later), attaches its onboarding steps, reopens a completed
// onboarding so the client is guided to fill them, and notifies the team.
export async function addClientService(
  projectId: string,
  code: string,
  packageKey?: string | null,
): Promise<{ ok: boolean; error?: string; redirectTo?: string }> {
  let access;
  try {
    access = await requireOnboardingAccess(projectId);
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Forbidden" };
  }

  const { valid, invalid } = parseServiceCodes([code]);
  if (invalid.length > 0 || valid.length !== 1) {
    return { ok: false, error: "Unknown service" };
  }
  const svc = valid[0];

  // Internal-only services are team-assigned — never self-serve addable by a
  // client. Guard here so a crafted request can't bypass the hidden picker.
  if (isInternalService(svc)) {
    return { ok: false, error: "Unknown service" };
  }

  // Every offering is identified by its packageKey — require + validate it.
  const pkgs = getPackages(await loadCatalog(), svc);
  if (!packageKey || !pkgs.some((p) => p.key === packageKey)) {
    return { ok: false, error: "Please choose a service to add." };
  }
  const pkgKey: string = packageKey;

  const clientAccountId = await resolveClientAccountId(projectId);
  if (!clientAccountId) {
    return { ok: false, error: "This project has no linked client." };
  }

  const existing = await prisma.clientService.findUnique({
    where: { clientAccountId_code_packageKey: { clientAccountId, code: svc, packageKey: pkgKey } },
    select: { id: true, billingStatus: true },
  });
  if (existing) {
    if (existing.billingStatus === BillingStatus.CANCELED) {
      // Re-activating a previously canceled offering — flip back to PENDING.
      await prisma.clientService.update({
        where: { id: existing.id },
        data: { billingStatus: BillingStatus.PENDING, requestedByClient: true },
      });
    } else {
      return { ok: false, error: "That service is already on your plan." };
    }
  } else {
    await prisma.clientService.create({
      data: {
        clientAccountId,
        code: svc,
        packageKey: pkgKey,
        billingStatus: BillingStatus.PENDING,
        requestedByClient: true,
      },
    });
  }

  // The new service adds onboarding steps. Reopen a completed onboarding so the
  // "Resume setup" banner returns and the client is guided to fill them.
  const onboardingId = await ensureOnboarding(projectId);
  const totalSteps = resolveSteps(await loadCatalog(), await loadServices(projectId)).length;
  await prisma.projectOnboarding.update({
    where: { id: onboardingId },
    data: { completedAt: null },
  });
  await recomputeProgress(onboardingId, totalSteps);

  const project = await prisma.project.findUnique({
    where: { id: projectId },
    select: { name: true },
  });
  await notifyProjectTeam(
    projectId,
    access.userId,
    `${project?.name ?? "Project"}: new service requested`,
    `The client added ${SERVICE_META[svc].label} — pending payment. Review their onboarding answers as they come in.`,
  );

  logActivity({
    projectId,
    userId: access.userId,
    type: ActivityTypes.SERVICE_ADDED,
    metadata: { code: svc, requestedByClient: true },
  });

  revalidatePath("/dashboard");
  revalidatePath(`/projects/${projectId}/onboarding`);
  revalidatePath(`/projects/${projectId}/settings`);
  return { ok: true, redirectTo: `/projects/${projectId}/onboarding` };
}

// Team-facing: update a single offering's billing status + last-paid date.
// Targets the offering by (code, packageKey). Cadence is fixed. Team-only.
export async function updateServiceBilling(
  projectId: string,
  code: string,
  packageKey: string | null,
  input: { billingStatus: string; lastPaidAt: string | null },
): Promise<{ ok: boolean; error?: string }> {
  const access = await requireServiceManageAccess(projectId);
  if (!access.ok) return { ok: false, error: access.error };

  const { valid, invalid } = parseServiceCodes([code]);
  if (invalid.length > 0 || valid.length !== 1) {
    return { ok: false, error: "Unknown service" };
  }
  const svc = valid[0];

  const validStatuses = Object.values(BillingStatus) as string[];
  if (!validStatuses.includes(input.billingStatus)) {
    return { ok: false, error: "Invalid billing status" };
  }

  let lastPaidAt: Date | null = null;
  if (input.lastPaidAt) {
    lastPaidAt = new Date(input.lastPaidAt);
    if (isNaN(lastPaidAt.getTime())) return { ok: false, error: "Invalid date" };
  }

  const clientAccountId = await resolveClientAccountId(projectId);
  if (!clientAccountId) return { ok: false, error: "This project has no linked client." };

  const existing = await prisma.clientService.findFirst({
    where: { clientAccountId, code: svc, packageKey },
    select: { id: true },
  });
  if (!existing) return { ok: false, error: "Service not on this client" };

  await prisma.clientService.update({
    where: { id: existing.id },
    data: { billingStatus: input.billingStatus as BillingStatus, lastPaidAt },
  });

  revalidatePath(`/projects/${projectId}/settings`);
  revalidatePath("/dashboard");
  return { ok: true };
}
