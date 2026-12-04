// Loads everything the Add clients screen shows (spec §5.3). Shared by the loadAddClients action
// (which authorizes first) and the portal page (which has already passed portalAuth, and reads
// in admin preview too). Reads only; the matcher enforces what each viewer may see.
import prisma from "@/lib/prisma";
import { listAgencyProperties } from "./lister";
import { matchBusinesses, type MatchRow } from "./match";
import { listReportingLogins, type ReportingLogin } from "./reporting-logins";

export type AddClientsData = {
  rows: MatchRow[];
  logins: ReportingLogin[];
  errors: Awaited<ReturnType<typeof listAgencyProperties>>["errors"];
};

export async function computeRows(agencyId: string, viewer: "agency" | "team") {
  const [{ properties, errors }, clients, logins] = await Promise.all([
    listAgencyProperties(agencyId),
    prisma.clientAccount.findMany({
      where: { agencyId, status: "ACTIVE" },
      select: { id: true, businessName: true, website: true },
      orderBy: { businessName: "asc" },
    }),
    listReportingLogins(agencyId),
  ]);
  // Cross-agency by necessity: who owns each found id. Only same-agency names reach the response (the matcher enforces it).
  const ownerRows = properties.length
    ? await prisma.clientDataSourceId.findMany({
        where: { active: true, externalId: { in: [...new Set(properties.map((p) => p.externalId))] } },
        select: { service: true, externalId: true, dataSource: { select: { clientAccount: { select: { id: true, agencyId: true, businessName: true } } } } },
      })
    : [];
  const owners = new Map<string, { clientAccountId: string; agencyId: string; businessName: string }>();
  for (const o of ownerRows) {
    const c = o.dataSource.clientAccount;
    owners.set(`${o.service}:${o.externalId}`, { clientAccountId: c.id, agencyId: c.agencyId, businessName: c.businessName });
  }
  const rows = matchBusinesses({ properties, clients, owners, agencyId, viewer });
  return { rows, logins, errors };
}


export async function loadAddClientsData(agencyId: string, viewer: "agency" | "team"): Promise<AddClientsData> {
  const { rows, logins, errors } = await computeRows(agencyId, viewer);
  // An agency never sees the platform account, not even in an error.
  return { rows, logins, errors: viewer === "agency" ? errors.filter((e) => e.via.kind !== "grey") : errors };
}
