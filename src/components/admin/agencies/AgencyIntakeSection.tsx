import prisma from "@/lib/prisma";
import { loadIntakeCatalog } from "@/lib/intake/catalog";
import { currentIntakeLink } from "@/lib/intake/links";
import { ALWAYS_REQUIRED, DEFAULT_COMMON_FIELDS, commonCandidates, parseAgencyIntakeForm } from "@/lib/intake/basic-form-shared";
import { IntakeLinkCard } from "./IntakeLinkCard";
import { IntakeFormEditor } from "./IntakeFormEditor";
import { listSubmissions } from "@/lib/intake/submissions";
import { IntakeQueueCard } from "./IntakeQueueCard";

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
    currentIntakeLink(agencyId),
    loadIntakeCatalog(),
    prisma.systemSettings.findUnique({ where: { id: "singleton" }, select: { intakeCommonFields: true } }),
    listSubmissions(agencyId),
  ]);
  if (!agency) return null;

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

  return (
    <div className={host === "portal" ? "grid gap-6" : "mt-8 grid gap-6 lg:grid-cols-2"}>
      <IntakeLinkCard
        agencyId={agencyId}
        currentUrl={link?.url ?? null}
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
      />
      <IntakeQueueCard rows={submissions} readOnly={readOnly} />
    </div>
  );
}
