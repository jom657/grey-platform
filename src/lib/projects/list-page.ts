// Projects list: keyset on (name, id), trigram-backed name search, server-side filters,
// per-column counts from one groupBy over the page's ids. 4 queries, constant:
// page of ids, matching count, one raw SQL load of the page's rows, the groupBy.
import { Prisma, type BillingStatus, type ProjectKind, type ProjectStatus, type ServiceCode } from "@prisma/client";
import prisma from "@/lib/prisma";
import { decodeCursor, encodeCursor } from "@/lib/pagination/keyset";

export const PROJECTS_PAGE_SIZE = 50;

const STATUSES: ProjectStatus[] = ["ONBOARDING", "IN_PROGRESS", "IN_REVIEW", "COMPLETED", "CANCELED"];
const KINDS: ProjectKind[] = ["CLIENT", "INTERNAL"];

export interface ProjectFilters {
  /** Effective status: an ONBOARDING project with tasks in an "In Progress" column counts as IN_PROGRESS. */
  status?: string[];
  kind?: string[];
  /** Department names. */
  departments?: string[];
  /** Member user ids. */
  members?: string[];
}

const strings = (v: string[] | undefined) =>
  Array.isArray(v) ? v.filter((x) => typeof x === "string").slice(0, 100) : [];

function filterWhere(f: ProjectFilters | undefined): Prisma.ProjectWhereInput[] {
  if (!f) return [];
  const out: Prisma.ProjectWhereInput[] = [];
  const status = strings(f.status).filter((s): s is ProjectStatus => (STATUSES as string[]).includes(s));
  if (status.length) {
    const autoInProgress: Prisma.ProjectWhereInput = {
      status: "ONBOARDING",
      columns: { some: { name: "In Progress", tasks: { some: {} } } },
    };
    const branches: Prisma.ProjectWhereInput[] = [];
    const plain = status.filter((s) => s !== "ONBOARDING" && s !== "IN_PROGRESS");
    if (plain.length) branches.push({ status: { in: plain } });
    if (status.includes("IN_PROGRESS")) branches.push({ status: "IN_PROGRESS" }, autoInProgress);
    if (status.includes("ONBOARDING")) branches.push({ status: "ONBOARDING", NOT: autoInProgress });
    out.push({ OR: branches });
  }
  const kind = strings(f.kind).filter((k): k is ProjectKind => (KINDS as string[]).includes(k));
  if (kind.length) out.push({ kind: { in: kind } });
  const departments = strings(f.departments);
  if (departments.length) out.push({ departments: { some: { name: { in: departments } } } });
  const members = strings(f.members);
  if (members.length) out.push({ members: { some: { id: { in: members } } } });
  return out;
}

type PersonRef = { id: string; name: string | null; image: string | null };
type RawProject = {
  id: string;
  name: string;
  description: string | null;
  status: string;
  kind: string;
  endedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  magnetClientId: number | null;
  clientAccountId: string | null;
  owner: { name: string | null } | null;
  departments: { name: string }[];
  businessName: string | null;
  services: { code: ServiceCode; packageKey: string | null; billingStatus: BillingStatus }[];
  members: PersonRef[];
  clientUsers: PersonRef[];
  columns: { id: string; name: string; isDone: boolean }[];
  membersCount: number;
  clientUsersCount: number;
};

export async function listProjectsPage(opts: {
  /** The access/scope filter (client link or agency display scope). */
  where: Prisma.ProjectWhereInput;
  q?: string | null;
  filters?: ProjectFilters;
  cursor?: string | null;
  pageSize?: number;
}) {
  const pageSize = opts.pageSize ?? PROJECTS_PAGE_SIZE;
  const q = opts.q?.trim();
  const base: Prisma.ProjectWhereInput = {
    AND: [opts.where, q ? { name: { contains: q, mode: "insensitive" } } : {}, ...filterWhere(opts.filters)],
  };
  const c = decodeCursor(opts.cursor);
  const after: Prisma.ProjectWhereInput =
    c && c.length === 2 && typeof c[0] === "string" && typeof c[1] === "string"
      ? { OR: [{ name: { gt: c[0] } }, { name: c[0], id: { gt: c[1] } }] }
      : {};

  const [idRows, total] = await Promise.all([
    prisma.project.findMany({
      where: { AND: [base, after] },
      select: { id: true, name: true },
      orderBy: [{ name: "asc" }, { id: "asc" }],
      take: pageSize + 1,
    }),
    prisma.project.count({ where: base }),
  ]);

  const hasMore = idRows.length > pageSize;
  const pageIds = hasMore ? idRows.slice(0, pageSize) : idRows;
  const last = pageIds[pageIds.length - 1];
  const nextCursor = hasMore && last ? encodeCursor([last.name, last.id]) : null;
  if (pageIds.length === 0) return { items: [], nextCursor: null as string | null, total };
  const ids = pageIds.map((p) => p.id);

  const [rows, grouped] = await Promise.all([
    prisma.$queryRaw<RawProject[]>`
      SELECT p.id, p.name, p.description, p.status::text AS status, p.kind::text AS kind,
             p."endedAt", p."createdAt", p."updatedAt", p."magnetClientId", p."clientAccountId",
             (SELECT json_build_object('name', o.name) FROM "User" o WHERE o.id = p."ownerId") AS owner,
             COALESCE((SELECT json_agg(json_build_object('name', d.name) ORDER BY d.name)
                         FROM "_ProjectDepartments" pd JOIN "Department" d ON d.id = pd."A"
                        WHERE pd."B" = p.id), '[]'::json) AS departments,
             ca."businessName" AS "businessName",
             COALESCE((SELECT json_agg(json_build_object('code', cs.code::text, 'packageKey', cs."packageKey",
                                                         'billingStatus', cs."billingStatus"::text)
                                       ORDER BY cs.code::text, cs."packageKey")
                         FROM "ClientService" cs WHERE cs."clientAccountId" = p."clientAccountId"), '[]'::json) AS services,
             COALESCE((SELECT json_agg(json_build_object('id', u.id, 'name', u.name, 'image', u.image) ORDER BY u.name, u.id)
                         FROM "_ProjectMembers" j JOIN "User" u ON u.id = j."B" WHERE j."A" = p.id), '[]'::json) AS members,
             COALESCE((SELECT json_agg(json_build_object('id', u.id, 'name', u.name, 'image', u.image) ORDER BY u.name, u.id)
                         FROM "_ProjectClients" j JOIN "User" u ON u.id = j."B" WHERE j."A" = p.id), '[]'::json) AS "clientUsers",
             COALESCE((SELECT json_agg(json_build_object('id', c.id, 'name', c.name, 'isDone', c."isDone") ORDER BY c.position, c.id)
                         FROM "Column" c WHERE c."projectId" = p.id), '[]'::json) AS columns,
             (SELECT count(*) FROM "_ProjectMembers" j WHERE j."A" = p.id)::int AS "membersCount",
             (SELECT count(*) FROM "_ProjectClients" j WHERE j."A" = p.id)::int AS "clientUsersCount"
        FROM "Project" p
        LEFT JOIN "ClientAccount" ca ON ca.id = p."clientAccountId"
       WHERE p.id IN (${Prisma.join(ids)})`,
    prisma.task.groupBy({
      by: ["columnId"],
      where: { projectId: { in: ids } },
      _count: { _all: true },
    }),
  ]);
  const perColumn = new Map(grouped.map((g) => [g.columnId, g._count._all]));
  const byId = new Map(rows.map((r) => [r.id, r]));

  const items = ids.flatMap((id) => {
    const r = byId.get(id);
    if (!r) return [];
    const { columns, services, businessName, membersCount, clientUsersCount, owner, ...p } = r;
    const cols = columns.map((col) => ({
      name: col.name,
      isDone: col.isDone,
      _count: { tasks: perColumn.get(col.id) ?? 0 },
    }));
    return [
      {
        ...p,
        status: p.status as ProjectStatus,
        kind: p.kind as ProjectKind,
        owner: owner ?? { name: null },
        services,
        magnetBusinessName: businessName ?? null,
        columns: cols,
        _count: {
          members: membersCount,
          clientUsers: clientUsersCount,
          tasks: cols.reduce((s, col) => s + col._count.tasks, 0),
        },
      },
    ];
  });
  return { items, nextCursor, total };
}
