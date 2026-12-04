// Loads everything the Add clients screen shows (spec §5.3). Shared by the loadAddClients action
// (which authorizes first) and the portal page (which has already passed portalAuth, and reads
// in admin preview too). Reads only; the matcher enforces what each viewer may see.
import prisma from "@/lib/prisma";
import { listAgencyProperties } from "./lister";
import { matchBusinesses, normalizeDomain, propertyDomain, type MatchRow } from "./match";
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
  const foreignClaims = viewer === "agency" ? await loadForeignClaims(agencyId, properties, clients) : new Set<string>();
  const rows = matchBusinesses({ properties, clients, owners, agencyId, viewer, foreignClaims });
  return { rows, logins, errors };
}

// Cross-agency by necessity (spec §5.3): which shared-account property domains that are also this
// agency's client websites some other agency's client uses too. Any status counts (archiving a
// client doesn't free its domain; ClientAccount has no deleted state). Only the domains leave this
// function; no other agency's names or ids.
async function loadForeignClaims(
  agencyId: string,
  properties: Awaited<ReturnType<typeof listAgencyProperties>>["properties"],
  clients: { website: string | null }[],
): Promise<Set<string>> {
  const own = new Set(clients.map((c) => normalizeDomain(c.website)).filter((d): d is string => !!d));
  const domains = [...new Set(properties.filter((p) => p.via.kind === "grey").map(propertyDomain))].filter(
    (d): d is string => !!d && own.has(d),
  );
  const claims = new Set<string>();
  if (!domains.length) return claims;
  const others = await prisma.clientAccount.findMany({
    where: { agencyId: { not: agencyId }, OR: domains.map((d) => ({ website: { contains: d, mode: "insensitive" as const } })) },
    select: { website: true },
  });
  for (const o of others) {
    const d = normalizeDomain(o.website);
    if (d && domains.includes(d)) claims.add(d);
  }
  return claims;
}

export async function loadAddClientsData(agencyId: string, viewer: "agency" | "team"): Promise<AddClientsData> {
  const { rows, logins, errors } = await computeRows(agencyId, viewer);
  // An agency never sees the platform account, not even in an error.
  return { rows, logins, errors: viewer === "agency" ? errors.filter((e) => e.via.kind !== "grey") : errors };
}
