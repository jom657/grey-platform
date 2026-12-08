// Loads everything the Add clients screen shows (spec §5.3). Shared by the loadAddClients action
// (which authorizes first) and the portal page (which has already passed portalAuth, and reads
// for a read-only team MEMBER too). Reads only; the matcher enforces what each viewer may see.
import prisma from "@/lib/prisma";
import { listAgencyProperties } from "./lister";
import { domainsOverlap, matchBusinesses, normalizeDomain, overlapSearchTerms, propertyDomain, type MatchRow } from "./match";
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

// Most foreign websites one Add clients load reads. Past it the claims can't be complete, so every
// queried domain is treated as claimed (fails closed).
const FOREIGN_CLAIMS_CAP = 1000;

// Cross-agency by necessity (spec §5.3): the websites of other agencies' clients that overlap a
// shared-account property domain which is also this agency's client website (equal, or one a
// subdomain of the other: domainsOverlap). Any status counts (archiving a client doesn't free its
// domain; ClientAccount has no deleted state). Only domains leave this function; no other
// agency's names or ids. The matcher applies domainsOverlap again (greyVisibleToAgency).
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
  const terms = [...new Set(domains.flatMap(overlapSearchTerms))];
  const others = await prisma.clientAccount.findMany({
    where: { agencyId: { not: agencyId }, OR: terms.map((t) => ({ website: { contains: t, mode: "insensitive" as const } })) },
    select: { website: true },
    take: FOREIGN_CLAIMS_CAP,
  });
  if (others.length >= FOREIGN_CLAIMS_CAP) {
    console.warn(`[add-clients] foreign claims hit the ${FOREIGN_CLAIMS_CAP} cap for agency ${agencyId}; hiding every shared-account domain`);
    return new Set(domains);
  }
  for (const o of others) {
    const d = normalizeDomain(o.website);
    if (d && domains.some((own) => domainsOverlap(d, own))) claims.add(d);
  }
  return claims;
}

export async function loadAddClientsData(agencyId: string, viewer: "agency" | "team"): Promise<AddClientsData> {
  const { rows, logins, errors } = await computeRows(agencyId, viewer);
  // An agency never sees the platform account, not even in an error.
  return { rows, logins, errors: viewer === "agency" ? errors.filter((e) => e.via.kind !== "grey") : errors };
}
