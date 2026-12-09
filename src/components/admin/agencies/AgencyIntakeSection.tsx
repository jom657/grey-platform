import prisma from "@/lib/prisma";
import { loadCatalog } from "@/lib/onboarding/load-catalog";
import { hasIntakeLink } from "@/lib/intake/links";
import { IntakeLinkCard } from "./IntakeLinkCard";
import { IntakeQueueCard, type IntakeRow } from "./IntakeQueueCard";

/** Intake link, offerings and review queue for one agency (team page, server component). */
export async function AgencyIntakeSection({
  agencyId,
  host = "team",
  readOnly = false,
}: {
  agencyId: string;
  host?: "team" | "portal";
  readOnly?: boolean;
}) {
  const [agency, link, catalog, submissions] = await Promise.all([
    prisma.agency.findUnique({ where: { id: agencyId }, select: { intakeOfferings: true } }),
    hasIntakeLink(agencyId),
    loadCatalog(),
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
        options={options}
        selected={agency.intakeOfferings}
        host={host}
        readOnly={readOnly}
      />
      {/* Reviewing submissions is the team's for now (approve and reject are team actions). */}
      {host === "team" && <IntakeQueueCard rows={rows} />}
    </div>
  );
}
