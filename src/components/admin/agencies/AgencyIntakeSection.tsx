import prisma from "@/lib/prisma";
import { loadCatalog } from "@/lib/onboarding/load-catalog";
import { hasIntakeLink } from "@/lib/intake/links";
import { ALWAYS_REQUIRED, DEFAULT_COMMON_FIELDS, commonCandidates, parseAgencyIntakeForm } from "@/lib/intake/basic-form";
import { IntakeLinkCard } from "./IntakeLinkCard";
import { IntakeFormEditor } from "./IntakeFormEditor";
import { IntakeQueueCard, type IntakeRow } from "./IntakeQueueCard";

/** Intake link, start-form editor and review queue for one agency (team page, server component). */
export async function AgencyIntakeSection({
  agencyId,
  host = "team",
  readOnly = false,
}: {
  agencyId: string;
  host?: "team" | "portal";
  readOnly?: boolean;
}) {
  const [agency, link, catalog, settings, submissions] = await Promise.all([
    prisma.agency.findUnique({ where: { id: agencyId }, select: { intakeForm: true } }),
    hasIntakeLink(agencyId),
    loadCatalog(),
    prisma.systemSettings.findUnique({ where: { id: "singleton" }, select: { intakeCommonFields: true } }),
    prisma.intakeSubmission.findMany({
      where: { agencyId },
      orderBy: { createdAt: "desc" },
      take: 50,
      select: {
        id: true,
        status: true,
        businessName: true,
        contactName: true,
        contactEmail: true,
        services: true,
        duplicateOfOtherAgency: true,
        projectId: true,
        rejectReason: true,
        createdAt: true,
      },
    }),
  ]);
  if (!agency) return null;

  const options = catalog.groups
    .filter((g) => !g.internalOnly)
    .flatMap((g) => (catalog.offeringsByGroup[g.key] ?? []).map((o) => ({ id: `${g.key}:${o.key}`, label: `${g.label}: ${o.label}` })));

  // The rows the form will ask: the platform's list (or the default one), resolved against the catalog.
  const candidates = new Map(commonCandidates(catalog).map((f) => [f.key, f]));
  const always = new Set<string>(ALWAYS_REQUIRED);
  const platformKeys = settings?.intakeCommonFields?.length ? settings.intakeCommonFields : [...DEFAULT_COMMON_FIELDS];
  const keys = [...new Set([...ALWAYS_REQUIRED.filter((k) => candidates.has(k)), ...platformKeys.filter((k) => candidates.has(k))])];
  const common = keys.map((key) => ({
    key,
    label: candidates.get(key)!.label,
    locked: always.has(key),
    platformRequired: candidates.get(key)!.required === true,
  }));
  const initialForm = parseAgencyIntakeForm(agency.intakeForm);

  const rows: IntakeRow[] = submissions.map((s) => ({
    ...s,
    status: String(s.status),
    services: (Array.isArray(s.services) ? s.services : []).map((x) => {
      const v = x as { code?: string; packageKey?: string };
      return options.find((o) => o.id === `${v.code}:${v.packageKey}`)?.label ?? `${v.code}`;
    }),
    createdAt: s.createdAt.toISOString(),
  }));

  return (
    <div className={host === "portal" ? "grid gap-6" : "mt-8 grid gap-6 lg:grid-cols-2"}>
      <IntakeLinkCard
        agencyId={agencyId}
        linkCreatedAt={(link?.rotatedAt ?? link?.createdAt)?.toISOString() ?? null}
        host={host}
        readOnly={readOnly}
      />
      <IntakeFormEditor
        key={JSON.stringify(initialForm)}
        host={host}
        agencyId={agencyId}
        readOnly={readOnly}
        common={common}
        initial={initialForm}
        previewUrl={null}
      />
      {/* Reviewing submissions is the team's for now (approve and reject are team actions). */}
      {host === "team" && <IntakeQueueCard rows={rows} />}
    </div>
  );
}
