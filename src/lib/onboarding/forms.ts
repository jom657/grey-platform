// Session-free read + write of a project's onboarding "Forms" — the answers a
// client submitted, grouped by service. Powers the bearer-auth'd external REST
// route + MCP tools (auth is enforced by the caller). Mirrors the read side of
// getOnboardingState and the write side of saveProjectForms, but without the
// session guard so external automations can read/import answers.
//
// NOTE: the DB helpers below (loadServicesForAccount, ensureOnboarding,
// recomputeProgress, flattenAnswers, projectAnswersToOverview, FRONT_PAGE_KEYS)
// are deliberate mirrors of the private helpers in src/actions/onboarding.ts —
// kept in sync by hand so this module stays free of that file's "use server"
// (session-action) semantics. If you change the write/overview-sync behavior
// there, update it here too.

import prisma from "@/lib/prisma";
import { revalidatePath } from "next/cache";
import { OnboardingStepStatus, ServiceCode } from "@prisma/client";
import {
  resolveSteps,
  resolveStepGroups,
  resolvePackageLabel,
  getPackages,
  SERVICE_ORDER,
  type Catalog,
  type ServiceSelection,
} from "@/lib/onboarding/catalog";
import { loadCatalog } from "@/lib/onboarding/load-catalog";
import { partitionFieldsByStep } from "@/lib/onboarding/field-map";
import { upsertClientAccountForProject } from "@/lib/clients/upsert";

export interface FormFieldView {
  key: string;
  label: string;
  type: string;
  /** The client's answer, or null when unanswered. */
  value: unknown;
  /** Catalog details for rendering the field (all optional, from the catalog). */
  options?: string[];
  help?: string;
  placeholder?: string;
  required?: boolean;
  instructions?: string[];
  /** grant-access only: the account to grant access to (portal replaces it). */
  grantTo?: string | null;
}

export interface FormStepView {
  key: string;
  title: string;
  description?: string;
  status: OnboardingStepStatus;
  fields: FormFieldView[];
}

export interface FormGroup {
  /** "GENERAL" for the shared business basics, otherwise a service group key (SEO / WEB / ADS / …). */
  code: string;
  /** Display label — "General" or the service group's label. */
  label: string;
  /** The offering tier — only when the group has a single selected offering; null when 0 or several. */
  packageKey: string | null;
  packageLabel: string | null;
  steps: FormStepView[];
}

export interface ProjectFormsView {
  projectId: string;
  projectName: string;
  services: {
    code: string;
    label: string;
    packageKey: string | null;
    packageLabel: string | null;
  }[];
  completion: { completedSections: number; totalSections: number; pct: number };
  /** The shared "General" basics group followed by one group per purchased service. */
  groups: FormGroup[];
}

// ─── Local helpers (mirror src/actions/onboarding.ts) ────────────────────────

function parseAnswers(raw: string | null): Record<string, unknown> {
  if (!raw) return {};
  try {
    const v = JSON.parse(raw);
    return v && typeof v === "object" ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

const isEmpty = (v: unknown) =>
  v === undefined || v === null || v === "" || (Array.isArray(v) && v.length === 0);

// À-la-carte: a client holds many offerings per group. Return them all, ordered
// by group then catalog offering order. Mirrors onboarding.ts loadServices.
async function loadServicesForAccount(
  clientAccountId: string | null,
  catalog: Catalog,
): Promise<ServiceSelection[]> {
  if (!clientAccountId) return [];
  const rows = await prisma.clientService.findMany({
    where: { clientAccountId },
    select: { code: true, packageKey: true },
  });
  return rows
    .map((r) => ({ code: r.code, packageKey: r.packageKey }))
    .sort((a, b) => {
      const g =
        SERVICE_ORDER.indexOf(a.code as ServiceCode) -
        SERVICE_ORDER.indexOf(b.code as ServiceCode);
      if (g !== 0) return g;
      const order = getPackages(catalog, a.code).map((p) => p.key);
      return order.indexOf(a.packageKey ?? "") - order.indexOf(b.packageKey ?? "");
    });
}

// Front-page fields the team's Overview tab renders. Mirror of onboarding.ts.
const FRONT_PAGE_KEYS = [
  "companyName", "clientName", "website", "businessPhone", "businessEmail",
  "businessAddress", "serviceArea", "businessDescription",
  "primaryGoal", "targetAudience", "competitors",
  "logo", "brandColors", "brandFonts", "toneOfVoice", "brandNotes",
] as const;

// Upsert the per-project onboarding row, stamping startedAt on first touch.
async function ensureOnboarding(projectId: string): Promise<string> {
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

async function recomputeProgress(onboardingId: string, totalSteps: number): Promise<number> {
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

function flattenAnswers(states: { answers: string | null }[]): Record<string, unknown> {
  const flat: Record<string, unknown> = {};
  for (const s of states) Object.assign(flat, parseAnswers(s.answers));
  return flat;
}

// Project answers into ProjectOverview so the team's Overview tab renders them.
// Verbatim mirror of onboarding.ts projectAnswersToOverview.
async function projectAnswersToOverview(
  projectId: string,
  flat: Record<string, unknown>,
  services: ServiceCode[],
  skippedTitles: string[],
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
    onboarding: {
      answers: flat,
      services,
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

// ─── Read ────────────────────────────────────────────────────────────────────

/**
 * Load a project's full onboarding form data — every step's fields + submitted
 * answers + per-step status, grouped by origin. Leads with the shared "General"
 * basics (business / goals / brand), then one group per purchased service.
 * Superset of the in-app Forms tab, which shows the service groups only.
 * Returns null when the project doesn't exist.
 */
export async function getProjectFormsData(
  projectId: string,
): Promise<ProjectFormsView | null> {
  const project = await prisma.project.findUnique({
    where: { id: projectId },
    select: { name: true, clientAccountId: true },
  });
  if (!project) return null;

  const catalog = await loadCatalog();
  const services = await loadServicesForAccount(project.clientAccountId, catalog);

  // Every group — the shared "General" basics first, then one per purchased
  // service. (The in-app Forms tab hides "common"; this surface returns it.)
  const groups = resolveStepGroups(catalog, services);

  // Persisted answers + status, keyed by step. No onboarding row → all pending.
  const onboarding = await prisma.projectOnboarding.findUnique({
    where: { projectId },
    select: { id: true },
  });
  const states = onboarding
    ? await prisma.onboardingStepState.findMany({
        where: { onboardingId: onboarding.id },
        select: { stepKey: true, status: true, answers: true },
      })
    : [];
  const byKey = new Map(states.map((s) => [s.stepKey, s]));

  // Pre-fill from fields captured at payment (ProjectOverview.frontPage) so
  // known basics aren't shown blank — saved answers always win, same as the tab.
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

  let completedSections = 0;
  let totalSections = 0;

  const groupViews: FormGroup[] = groups.map((group) => {
    const isCommon = group.key === "common";
    const code = isCommon ? "GENERAL" : group.key;
    const groupSels = isCommon ? [] : services.filter((s) => s.code === code);
    // Only a single-offering group has an unambiguous package; the top-level
    // `services` array carries the full per-offering breakdown either way.
    const singlePkg = groupSels.length === 1 ? groupSels[0].packageKey : null;

    const steps: FormStepView[] = group.steps.map((step) => {
      const st = byKey.get(step.key);
      const answers = parseAnswers(st?.answers ?? null);
      for (const f of step.fields) {
        if (isEmpty(answers[f.key]) && !isEmpty(frontPage[f.key])) {
          answers[f.key] = frontPage[f.key];
        }
      }
      const status = st?.status ?? OnboardingStepStatus.PENDING;
      totalSections += 1;
      if (status === OnboardingStepStatus.COMPLETED) completedSections += 1;
      return {
        key: step.key,
        title: step.title,
        description: step.description,
        status,
        fields: step.fields.map((f) => ({
          key: f.key,
          label: f.label,
          type: f.type,
          value: isEmpty(answers[f.key]) ? null : answers[f.key],
          ...(f.options ? { options: f.options } : {}),
          ...(f.help ? { help: f.help } : {}),
          ...(f.placeholder ? { placeholder: f.placeholder } : {}),
          ...(f.required ? { required: f.required } : {}),
          ...(f.instructions ? { instructions: f.instructions } : {}),
          ...(f.grantTo ? { grantTo: f.grantTo } : {}),
        })),
      };
    });
    return {
      code,
      label: group.label,
      packageKey: singlePkg,
      packageLabel: singlePkg ? resolvePackageLabel(catalog, code, singlePkg) : null,
      steps,
    };
  });

  const pct = totalSections
    ? Math.round((completedSections / totalSections) * 100)
    : 0;

  return {
    projectId,
    projectName: project.name,
    services: services.map((s) => ({
      code: s.code,
      label: catalog.groups.find((g) => g.key === s.code)?.label ?? s.code,
      packageKey: s.packageKey,
      packageLabel: resolvePackageLabel(catalog, s.code, s.packageKey),
    })),
    completion: { completedSections, totalSections, pct },
    groups: groupViews,
  };
}

// ─── Write ───────────────────────────────────────────────────────────────────

/** Thrown by setProjectFormAnswers on a bad request. statusCode maps to HTTP. */
export class FormWriteError extends Error {
  constructor(
    message: string,
    public statusCode = 400,
    public unknownFields?: string[],
  ) {
    super(message);
    this.name = "FormWriteError";
  }
}

export interface SetFormAnswersResult {
  projectId: string;
  fieldsWritten: number;
  updatedSteps: { key: string; title: string; status: OnboardingStepStatus }[];
  completion: { completedSections: number; totalSections: number; pct: number };
}

// Core writer — mirror of saveProjectForms' post-auth body. Replaces each given
// step's answers wholesale (callers merge beforehand if they want partial
// writes), marks a step COMPLETED when it holds a value, and re-syncs the
// team's Overview + the central ClientAccount. Caller supplies the already-
// loaded catalog + services.
async function writeProjectFormAnswers(
  projectId: string,
  answersByStep: Record<string, Record<string, unknown>>,
  catalog: Catalog,
  services: ServiceSelection[],
): Promise<void> {
  const steps = resolveSteps(catalog, services);
  const stepByKey = new Map(steps.map((s) => [s.key, s]));
  const onboardingId = await ensureOnboarding(projectId);

  const existing = await prisma.onboardingStepState.findMany({
    where: { onboardingId },
    select: { stepKey: true, status: true },
  });
  const statusByKey = new Map(existing.map((s) => [s.stepKey, s.status]));

  const hasValue = (ans: Record<string, unknown>) =>
    Object.values(ans).some((v) => !isEmpty(v));

  const ops = Object.entries(answersByStep)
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

  const allStates = await prisma.onboardingStepState.findMany({
    where: { onboardingId },
    select: { stepKey: true, status: true, answers: true },
  });
  const flat = flattenAnswers(allStates);
  const skippedTitles = allStates
    .filter((s) => s.status === OnboardingStepStatus.SKIPPED && stepByKey.has(s.stepKey))
    .map((s) => stepByKey.get(s.stepKey)!.title);
  await projectAnswersToOverview(
    projectId,
    flat,
    services.map((s) => s.code as ServiceCode),
    skippedTitles,
  );

  try {
    await upsertClientAccountForProject(projectId, { frontPage: flat });
  } catch (err) {
    console.error("[clients] ClientAccount sync from forms write failed:", (err as Error).message);
  }

  revalidatePath(`/projects/${projectId}`);
  revalidatePath(`/projects/${projectId}/onboarding`);
  revalidatePath("/dashboard");
}

/**
 * Import/write onboarding answers from a flat { fieldKey: value } map. Each
 * field is routed to its owning step via the resolved catalog, MERGED into that
 * step's existing answers (a partial write never clobbers untouched fields), and
 * the step is marked COMPLETED. Rejects the whole batch if any field key is
 * unknown for this project (so a mapping typo surfaces instead of vanishing).
 *
 * Field keys are the `key`s returned by getProjectFormsData — read first, map,
 * then write. Values should be proper JSON types (booleans for yes/no fields,
 * arrays for multiselect). Auth is the caller's responsibility.
 */
export async function setProjectFormAnswers(
  projectId: string,
  fieldValues: Record<string, unknown>,
): Promise<SetFormAnswersResult> {
  const project = await prisma.project.findUnique({
    where: { id: projectId },
    select: { clientAccountId: true },
  });
  if (!project) throw new FormWriteError("Project not found", 404);

  const keys = Object.keys(fieldValues ?? {});
  if (keys.length === 0) {
    throw new FormWriteError("No field values provided", 400);
  }

  const catalog = await loadCatalog();
  const services = await loadServicesForAccount(project.clientAccountId, catalog);
  const steps = resolveSteps(catalog, services);

  const { byStep, unknown } = partitionFieldsByStep(steps, fieldValues);
  if (unknown.length > 0) {
    throw new FormWriteError(
      `Unknown field key(s): ${unknown.join(", ")}. Call get_project_forms to see the valid field keys for this project.`,
      400,
      unknown,
    );
  }

  // Merge incoming fields into each touched step's existing answers so partial
  // writes don't drop fields the caller didn't send.
  const onboarding = await prisma.projectOnboarding.findUnique({
    where: { projectId },
    select: { id: true },
  });
  const existingByStep = new Map<string, Record<string, unknown>>();
  if (onboarding) {
    const rows = await prisma.onboardingStepState.findMany({
      where: { onboardingId: onboarding.id, stepKey: { in: Object.keys(byStep) } },
      select: { stepKey: true, answers: true },
    });
    for (const r of rows) existingByStep.set(r.stepKey, parseAnswers(r.answers));
  }
  const answersByStep: Record<string, Record<string, unknown>> = {};
  for (const [stepKey, fields] of Object.entries(byStep)) {
    answersByStep[stepKey] = { ...(existingByStep.get(stepKey) ?? {}), ...fields };
  }

  await writeProjectFormAnswers(projectId, answersByStep, catalog, services);

  // Reload to report per-step status + fresh completion.
  const data = await getProjectFormsData(projectId);
  const touched = new Set(Object.keys(byStep));
  const updatedSteps: SetFormAnswersResult["updatedSteps"] = [];
  for (const g of data?.groups ?? []) {
    for (const s of g.steps) {
      if (touched.has(s.key)) updatedSteps.push({ key: s.key, title: s.title, status: s.status });
    }
  }

  return {
    projectId,
    fieldsWritten: keys.length,
    updatedSteps,
    completion: data?.completion ?? { completedSections: 0, totalSections: 0, pct: 0 },
  };
}
