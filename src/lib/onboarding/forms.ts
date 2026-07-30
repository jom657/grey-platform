// Session-free read of a project's "Forms" tab — the service-grouped onboarding
// answers the client submitted. Mirrors the data the ProjectFormsTab renders
// (src/components/project/project-forms-tab.tsx) and the read side of
// getOnboardingState, but without the session-bound access guard so the
// bearer-auth'd REST route + MCP tool can share one code path (auth is enforced
// by the caller). Read-only: never creates the ProjectOnboarding row as a side
// effect the way getOnboardingState's ensureOnboarding does.

import prisma from "@/lib/prisma";
import { OnboardingStepStatus } from "@prisma/client";
import {
  resolveStepGroups,
  resolvePackageLabel,
  type ServiceSelection,
} from "@/lib/onboarding/catalog";
import { loadCatalog } from "@/lib/onboarding/load-catalog";

export interface FormFieldView {
  key: string;
  label: string;
  type: string;
  /** The client's answer, or null when unanswered. */
  value: unknown;
}

export interface FormStepView {
  key: string;
  title: string;
  description?: string;
  status: OnboardingStepStatus;
  fields: FormFieldView[];
}

export interface FormGroup {
  /** "GENERAL" for the shared business basics, otherwise a ServiceCode (SEO / WEB / ADS). */
  code: string;
  /** Display label — "General" or the service's SERVICE_META label. */
  label: string;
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

/**
 * Load a project's full onboarding form data — every step's fields + submitted
 * answers + per-step status, grouped by origin. Leads with the shared "General"
 * basics (business / goals / brand), then one group per purchased service
 * (SEO / WEB / ADS). This is a superset of the in-app Forms tab, which shows the
 * service groups only (the General basics render in the Client Details tab).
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

  // Services owned by the linked client account (null for INTERNAL projects).
  const services: ServiceSelection[] = [];
  if (project.clientAccountId) {
    const rows = await prisma.clientService.findMany({
      where: { clientAccountId: project.clientAccountId },
      select: { code: true, packageKey: true },
    });
    for (const g of catalog.groups) {
      const row = rows.find((r) => (r.code as string) === g.key);
      if (row) services.push({ code: g.key, packageKey: row.packageKey });
    }
  }

  // Every group — the shared "General" basics first, then one per purchased
  // service. (The in-app Forms tab hides "common"; this endpoint returns it.)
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
    const sel = isCommon ? undefined : services.find((s) => s.code === code);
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
        })),
      };
    });
    return {
      code,
      label: group.label,
      packageKey: sel?.packageKey ?? null,
      packageLabel: sel ? resolvePackageLabel(catalog, sel.code, sel.packageKey) : null,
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
