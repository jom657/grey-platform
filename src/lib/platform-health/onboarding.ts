// Onboarding matrix (operator console Task 5): every active client against the
// services it should have connected. Read-only, set-based: a fixed number of
// queries whatever the number of agencies or clients. HighLevel and CallRail
// are out of scope.
//
// BROKEN (final review I9) follows the login the client actually resolves to,
// read from open problems (reconcile): a pinned login if set, else the client's
// own login for that service, else the agency's, else the grey account. So a
// broken agency login or a disconnected grey account never reads "75 of 75".
// GA and Search Console have no AgencyConnection: the agency's own login for
// them is its reporting login (AgencyGoogleLogin), read from the rows themselves.
// The summary on the Health page (onboardingSummary, I8) is one grouped SQL
// count that applies the same rule without building any cell.
import { Prisma } from "@prisma/client";
import prisma from "@/lib/prisma";
import { agencyHasFeature } from "@/lib/agencies/features";
import { isPlatformGrant } from "@/lib/agencies/google-oauth";
import { ensureFreshIssues } from "./reconcile";

export type CellState = "CONNECTED" | "MISSING" | "BROKEN" | "NOT_USED" | "NOT_APPLICABLE";
export const ONBOARDING_SERVICES = ["GOOGLE_GBP", "GOOGLE_GSC", "GOOGLE_GA", "WEBSITE", "DRIVE", "GOOGLE_ADS", "LSA"] as const;
export type OnboardingService = (typeof ONBOARDING_SERVICES)[number];
export const REQUIRED_SERVICES: OnboardingService[] = ["GOOGLE_GBP", "GOOGLE_GSC", "GOOGLE_GA", "WEBSITE", "DRIVE"];
export type Cells = Record<OnboardingService, CellState>;

export type OnboardingAgency = {
  agencyId: string;
  agencyName: string;
  clients: Array<{ id: string; name: string; cells: Cells; complete: boolean }>;
};

const GOOGLE_CELLS = ["GOOGLE_GBP", "GOOGLE_GSC", "GOOGLE_GA", "GOOGLE_ADS"] as const;
/** The Google cells every client needs (the summary checks only these). */
const REQUIRED_GOOGLE = ["GOOGLE_GBP", "GOOGLE_GSC", "GOOGLE_GA"] as const;
const CLIENT_CONN = "login:ClientConnection:";
const AGENCY_CONN = "login:AgencyConnection:";
const PLATFORM_CONN = "login:PlatformConnection:";
/** Services whose agency login is a reporting login (REPORTING_LOGIN_SERVICES in the resolver). */
const REPORTING_SERVICES: readonly string[] = ["GOOGLE_GA", "GOOGLE_GSC"];
const digits = (s: string) => s.replace(/\D/g, "");
/** Same test as the summary's SQL `!~ '^[[:space:]]*$'`: some non-space character. */
const filled = (s: string | null | undefined) => !!s && /\S/.test(s);

/** Logins with an open problem (LOGIN_BROKEN / GREY_NOT_CONNECTED), by row id. */
export type BrokenLogins = { clientConns: Set<string>; agencyConns: Set<string>; greyDown: boolean; greyAdsDown: boolean };

/** One or two queries: the open login problems and, if any, the grey rows' services. */
export async function readBrokenLogins(): Promise<BrokenLogins> {
  const issues = await prisma.platformIssue.findMany({
    where: {
      resolvedAt: null,
      OR: [
        { subjectKey: { startsWith: CLIENT_CONN } },
        { subjectKey: { startsWith: AGENCY_CONN } },
        { subjectKey: { startsWith: PLATFORM_CONN } },
        { subjectKey: "grey:GOOGLE" },
      ],
    },
    select: { subjectKey: true, clientAccountId: true },
  });
  const out: BrokenLogins = { clientConns: new Set(), agencyConns: new Set(), greyDown: false, greyAdsDown: false };
  const pcIds: string[] = [];
  for (const i of issues) {
    if (i.subjectKey === "grey:GOOGLE") out.greyDown = true;
    else if (i.subjectKey.startsWith(CLIENT_CONN)) out.clientConns.add(i.subjectKey.slice(CLIENT_CONN.length));
    else if (i.subjectKey.startsWith(AGENCY_CONN)) out.agencyConns.add(i.subjectKey.slice(AGENCY_CONN.length));
    else if (i.subjectKey.startsWith(PLATFORM_CONN)) pcIds.push(i.subjectKey.slice(PLATFORM_CONN.length));
  }
  if (pcIds.length) {
    const rows = await prisma.platformConnection.findMany({ where: { id: { in: pcIds } }, select: { id: true, service: true } });
    for (const r of rows) {
      if (r.service === "GOOGLE") out.greyDown = true;
      else if (r.service === "GOOGLE_ADS") out.greyAdsDown = true;
    }
  }
  return out;
}

/**
 * Agency reporting logins (AgencyGoogleLogin): the working ones as
 * `<agencyId>:<loginId>`, and which agencies have any / a working one.
 * Working = CONNECTED on the platform OAuth client, the resolver's test.
 */
export type ReportingLogins = { working: Set<string>; agenciesWithAny: Set<string>; agenciesWithWorking: Set<string> };

/** One query, whatever the number of agencies. */
export async function readReportingLogins(agencyWhere: { agencyId?: string | { in: string[] } } = {}): Promise<ReportingLogins> {
  const rows = await prisma.agencyGoogleLogin.findMany({
    where: agencyWhere,
    select: { id: true, agencyId: true, status: true, oauthClientId: true },
  });
  const out: ReportingLogins = { working: new Set(), agenciesWithAny: new Set(), agenciesWithWorking: new Set() };
  for (const r of rows) {
    out.agenciesWithAny.add(r.agencyId);
    if (r.status === "CONNECTED" && isPlatformGrant(r.oauthClientId)) {
      out.working.add(`${r.agencyId}:${r.id}`);
      out.agenciesWithWorking.add(r.agencyId);
    }
  }
  return out;
}

/**
 * Is the login this client's service resolves to broken? The resolver's order
 * (src/lib/platform/client-login.ts): the reporting login the source is tied to
 * alone; else a pinned login only; else the client's own row, else the
 * agency's, else the grey account (grey Ads also needs the grey Ads row). The
 * agency's login for GA and Search Console is its reporting login: none at all
 * goes on to grey, some but none working is broken. A pinned or tied login
 * that doesn't exist is broken (the resolver errors).
 */
export function resolvedLoginBroken(input: {
  service: string;
  agencyId: string;
  pinned: string | null;
  agencyLoginId: string | null;
  clientConnId: string | null;
  agencyConnId: string | null;
  broken: BrokenLogins;
  reporting: ReportingLogins;
}): boolean {
  const { broken: b, reporting: r } = input;
  if (input.agencyLoginId) return !r.working.has(`${input.agencyId}:${input.agencyLoginId}`);
  const grey = b.greyDown || (input.service === "GOOGLE_ADS" && b.greyAdsDown);
  const client = input.clientConnId ? b.clientConns.has(input.clientConnId) : null;
  const agency = input.agencyConnId
    ? b.agencyConns.has(input.agencyConnId)
    : REPORTING_SERVICES.includes(input.service) && r.agenciesWithAny.has(input.agencyId)
      ? !r.agenciesWithWorking.has(input.agencyId)
      : null;
  if (input.pinned === "CLIENT") return client ?? true;
  if (input.pinned === "AGENCY") return agency ?? true;
  if (input.pinned === "GREY") return grey;
  return client ?? agency ?? grey;
}

/** `agencyIds` (Health's Expand all) scopes to several agencies in the same fixed number of queries. */
export async function onboardingMatrix(scope: { agencyId: string | null; agencyIds?: string[] }): Promise<OnboardingAgency[]> {
  await ensureFreshIssues();
  const agencyWhere = scope.agencyIds
    ? { agencyId: { in: scope.agencyIds } }
    : scope.agencyId
      ? { agencyId: scope.agencyId }
      : {};

  const [agencies, clients, broken, clientConns, agencyConns, reporting] = await Promise.all([
    prisma.agency.findMany({
      where: scope.agencyIds ? { id: { in: scope.agencyIds } } : scope.agencyId ? { id: scope.agencyId } : {},
      select: { id: true, name: true, kind: true, features: true },
      orderBy: { name: "asc" },
    }),
    prisma.clientAccount.findMany({
      where: { status: "ACTIVE", ...agencyWhere },
      select: {
        id: true,
        businessName: true,
        agencyId: true,
        website: true,
        clientDrive: true,
        lsaCustomerId: true,
        unusedServices: true,
        dataSources: {
          select: { service: true, pinned: true, agencyLoginId: true, ids: { where: { active: true, releasedAt: null }, select: { externalId: true } } },
        },
      },
      orderBy: { businessName: "asc" },
    }),
    readBrokenLogins(),
    prisma.clientConnection.findMany({
      where: { service: { in: [...GOOGLE_CELLS] }, clientAccount: { status: "ACTIVE", ...agencyWhere } },
      select: { id: true, clientAccountId: true, service: true },
    }),
    prisma.agencyConnection.findMany({
      where: { service: { in: [...GOOGLE_CELLS] }, ...agencyWhere },
      select: { id: true, agencyId: true, service: true },
    }),
    readReportingLogins(agencyWhere),
  ]);

  const clientConn = new Map(clientConns.map((c) => [`${c.clientAccountId}:${c.service}`, c.id]));
  const agencyConn = new Map(agencyConns.map((c) => [`${c.agencyId}:${c.service}`, c.id]));
  const byAgency = new Map<string, OnboardingAgency>(
    agencies.map((a) => [a.id, { agencyId: a.id, agencyName: a.name, clients: [] }]),
  );
  const agencyById = new Map(agencies.map((a) => [a.id, a]));

  for (const c of clients) {
    const bucket = byAgency.get(c.agencyId);
    const agency = agencyById.get(c.agencyId);
    if (!bucket || !agency) continue;

    const source = (service: string) => c.dataSources.find((d) => d.service === service);
    const idsFor = (service: string) => source(service)?.ids ?? [];
    const cells = {} as Cells;
    for (const s of GOOGLE_CELLS) {
      const isBroken = resolvedLoginBroken({
        service: s,
        agencyId: c.agencyId,
        pinned: source(s)?.pinned ?? null,
        agencyLoginId: source(s)?.agencyLoginId ?? null,
        clientConnId: clientConn.get(`${c.id}:${s}`) ?? null,
        agencyConnId: agencyConn.get(`${c.agencyId}:${s}`) ?? null,
        broken,
        reporting,
      });
      cells[s] = idsFor(s).length === 0 ? "MISSING" : isBroken ? "BROKEN" : "CONNECTED";
    }
    cells.WEBSITE = filled(c.website) ? "CONNECTED" : "MISSING";
    cells.DRIVE = filled(c.clientDrive) ? "CONNECTED" : "MISSING";
    if (c.unusedServices.includes("GOOGLE_ADS")) cells.GOOGLE_ADS = "NOT_USED";

    if (!agencyHasFeature(agency, "tool:lsa")) cells.LSA = "NOT_APPLICABLE";
    else if (c.unusedServices.includes("LSA")) cells.LSA = "NOT_USED";
    else {
      const listed = new Set((c.lsaCustomerId ?? "").split(/[,\s]+/).map(digits).filter(Boolean));
      cells.LSA = idsFor("GOOGLE_ADS").some((i) => listed.has(digits(i.externalId))) ? "CONNECTED" : "MISSING";
    }

    bucket.clients.push({
      id: c.id,
      name: c.businessName,
      cells,
      complete: REQUIRED_SERVICES.every((s) => cells[s] === "CONNECTED"),
    });
  }
  return agencies.map((a) => byAgency.get(a.id)!);
}

/** SQL for "this required Google service has an id and its resolved login works" (same rule as resolvedLoginBroken). */
function googleOk(service: (typeof REQUIRED_GOOGLE)[number], b: BrokenLogins, r: ReportingLogins): Prisma.Sql {
  const t = service.toLowerCase().replace("google_", "");
  const d = Prisma.raw(`d_${t}`);
  const cc = Prisma.raw(`cc_${t}`);
  const ac = Prisma.raw(`ac_${t}`);
  const clientBroken = [...b.clientConns];
  const agencyBroken = [...b.agencyConns];
  // The agency's login: its connection row, else (GA and Search Console) its
  // reporting logins; NULL when it has none, so the walk goes on to grey.
  const agency = REPORTING_SERVICES.includes(service)
    ? Prisma.sql`(CASE
        WHEN ${ac}.id IS NOT NULL THEN ${ac}.id = ANY(${agencyBroken}::text[])
        WHEN c."agencyId" = ANY(${[...r.agenciesWithAny]}::text[]) THEN NOT c."agencyId" = ANY(${[...r.agenciesWithWorking]}::text[])
      END)`
    : Prisma.sql`(CASE WHEN ${ac}.id IS NOT NULL THEN ${ac}.id = ANY(${agencyBroken}::text[]) END)`;
  return Prisma.sql`(
    EXISTS (SELECT 1 FROM "ClientDataSourceId" i WHERE i."dataSourceId" = ${d}.id AND i.active AND i."releasedAt" IS NULL)
    AND NOT (CASE
      WHEN ${d}."agencyLoginId" IS NOT NULL THEN NOT (c."agencyId" || ':' || ${d}."agencyLoginId") = ANY(${[...r.working]}::text[])
      ELSE CASE ${d}.pinned
        WHEN 'CLIENT' THEN ${cc}.id IS NULL OR ${cc}.id = ANY(${clientBroken}::text[])
        WHEN 'AGENCY' THEN coalesce(${agency}, true)
        WHEN 'GREY' THEN ${b.greyDown}::boolean
        ELSE CASE
          WHEN ${cc}.id IS NOT NULL THEN ${cc}.id = ANY(${clientBroken}::text[])
          ELSE coalesce(${agency}, ${b.greyDown}::boolean)
        END
      END
    END)
  )`;
}

function googleJoins(service: (typeof REQUIRED_GOOGLE)[number]): Prisma.Sql {
  const t = service.toLowerCase().replace("google_", "");
  return Prisma.raw(`
    LEFT JOIN "ClientDataSource" d_${t} ON d_${t}."clientAccountId" = c.id AND d_${t}.service = '${service}'
    LEFT JOIN "ClientConnection" cc_${t} ON cc_${t}."clientAccountId" = c.id AND cc_${t}.service = '${service}'
    LEFT JOIN "AgencyConnection" ac_${t} ON ac_${t}."agencyId" = c."agencyId" AND ac_${t}.service = '${service}'`);
}

/**
 * Complete / total per agency for the Health page, plus how many clients have each
 * required account linked and working (Setup to finish), without building the matrix:
 * agencies, the open login problems (one or two queries) and one grouped count,
 * whatever the number of clients. "Complete" is the matrix's rule: GBP, GSC and
 * GA each have an active id on a working resolved login, plus website and Drive.
 */
export async function onboardingSummary(
  scope: { agencyId: string | null },
): Promise<
  Array<{ agencyId: string; agencyName: string; complete: number; total: number; none: number; ok: Record<"GOOGLE_GBP" | "GOOGLE_GSC" | "GOOGLE_GA" | "WEBSITE" | "DRIVE", number> }>
> {
  const [agencies, broken, reporting] = await Promise.all([
    prisma.agency.findMany({
      where: scope.agencyId ? { id: scope.agencyId } : {},
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    }),
    readBrokenLogins(),
    readReportingLogins(scope.agencyId ? { agencyId: scope.agencyId } : {}),
  ]);
  const website = Prisma.sql`coalesce(c.website, '') !~ '^[[:space:]]*$'`;
  const drive = Prisma.sql`coalesce(c."clientDrive", '') !~ '^[[:space:]]*$'`;
  const [gbp, gsc, ga] = REQUIRED_GOOGLE.map((s) => googleOk(s, broken, reporting));
  const complete = Prisma.join([website, drive, gbp, gsc, ga], " AND ");
  // A client with none of the five linked and working. coalesce: a NULL from the
  // LEFT JOINs counts as not linked, so NOT (NULL OR false) can't drop the row.
  const anyLinked = Prisma.join([website, drive, gbp, gsc, ga].map((e) => Prisma.sql`(${e})`), " OR ");
  type N = bigint | number;
  const rows = await prisma.$queryRaw<
    Array<{ agencyId: string; total: N; complete: N; none_linked: N; ok_gbp: N; ok_gsc: N; ok_ga: N; ok_website: N; ok_drive: N }>
  >`
    SELECT c."agencyId", count(*) AS total, count(*) FILTER (WHERE ${complete}) AS complete,
           count(*) FILTER (WHERE NOT coalesce(${anyLinked}, false)) AS none_linked,
           count(*) FILTER (WHERE ${gbp}) AS ok_gbp, count(*) FILTER (WHERE ${gsc}) AS ok_gsc,
           count(*) FILTER (WHERE ${ga}) AS ok_ga, count(*) FILTER (WHERE ${website}) AS ok_website,
           count(*) FILTER (WHERE ${drive}) AS ok_drive
      FROM "ClientAccount" c
      ${Prisma.join(REQUIRED_GOOGLE.map(googleJoins), " ")}
     WHERE c.status = 'ACTIVE' ${scope.agencyId ? Prisma.sql`AND c."agencyId" = ${scope.agencyId}` : Prisma.empty}
     GROUP BY c."agencyId"`;
  const by = new Map(rows.map((r) => [r.agencyId, r]));
  return agencies.map((a) => {
    const r = by.get(a.id);
    return {
      agencyId: a.id,
      agencyName: a.name,
      complete: Number(r?.complete ?? 0),
      total: Number(r?.total ?? 0),
      none: Number(r?.none_linked ?? 0),
      // Clients with each required account linked and working (same rule as the matrix cells).
      ok: {
        GOOGLE_GBP: Number(r?.ok_gbp ?? 0),
        GOOGLE_GSC: Number(r?.ok_gsc ?? 0),
        GOOGLE_GA: Number(r?.ok_ga ?? 0),
        WEBSITE: Number(r?.ok_website ?? 0),
        DRIVE: Number(r?.ok_drive ?? 0),
      },
    };
  });
}

export type AgencyChecklistItem = { key: "brand" | "replyTo" | "owner" | "logins" | "analytics"; label: string; ok: boolean; detail: string };

/** Agency-level setup checklist for the top of the onboarding page (spec §5.3). */
export async function agencyChecklists(
  scope: { agencyId: string | null },
): Promise<Array<{ agencyId: string; agencyName: string; items: AgencyChecklistItem[] }>> {
  const where = scope.agencyId ? { id: scope.agencyId } : {};
  const [agencies, owners, conns, grey] = await Promise.all([
    prisma.agency.findMany({
      where,
      select: { id: true, name: true, kind: true, brandName: true, logoUrl: true, replyToEmail: true, features: true },
      orderBy: { name: "asc" },
    }),
    prisma.user.findMany({
      where: { agencyRole: "OWNER", agencyId: scope.agencyId ?? { not: null } },
      select: { agencyId: true },
    }),
    prisma.agencyConnection.findMany({
      where: { service: { startsWith: "GOOGLE_" }, status: { not: "BROKEN" }, ...(scope.agencyId ? { agencyId: scope.agencyId } : {}) },
      select: { agencyId: true },
    }),
    prisma.platformConnection.findUnique({ where: { service: "GOOGLE" }, select: { status: true } }),
  ]);
  const greyOk = grey?.status === "CONNECTED";
  const hasOwner = new Set(owners.map((o) => o.agencyId));
  const hasLogin = new Set(conns.map((c) => c.agencyId));
  return agencies.map((a) => ({
    agencyId: a.id,
    agencyName: a.name,
    items: [
      { key: "brand", label: "Brand", ok: !!a.brandName.trim() && !!a.logoUrl, detail: a.logoUrl ? "Name and logo set" : "No logo yet" },
      { key: "replyTo", label: "Reply-to", ok: !!a.replyToEmail?.trim(), detail: a.replyToEmail?.trim() || "Not set" },
      { key: "owner", label: "Owner invited", ok: hasOwner.has(a.id), detail: hasOwner.has(a.id) ? "Owner has an account" : "No owner yet" },
      {
        key: "logins",
        label: "Logins",
        // Without its own Google login the agency runs on the grey account, which must be up (review M3).
        ok: hasLogin.has(a.id) || greyOk,
        detail: hasLogin.has(a.id) ? "Own Google login" : greyOk ? "Grey fallback" : "No Google login (the grey account is down)",
      },
      { key: "analytics", label: "Analytics", ok: agencyHasFeature(a, "tool:analytics"), detail: agencyHasFeature(a, "tool:analytics") ? "On" : "Off" },
    ],
  }));
}
