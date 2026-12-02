// Projects list: keyset on (name, id), trigram-backed name search, per-column task
// counts from one groupBy over the page's ids. 3 queries however large the list is.
import type { Prisma } from "@prisma/client";
import prisma from "@/lib/prisma";
import { decodeCursor, encodeCursor } from "@/lib/pagination/keyset";

export const PROJECTS_PAGE_SIZE = 50;

export async function listProjectsPage(opts: {
  /** The access/scope filter (client link or agency display scope). */
  where: Prisma.ProjectWhereInput;
  q?: string | null;
  cursor?: string | null;
  pageSize?: number;
}) {
  const pageSize = opts.pageSize ?? PROJECTS_PAGE_SIZE;
  const q = opts.q?.trim();
  const base: Prisma.ProjectWhereInput = {
    AND: [opts.where, q ? { name: { contains: q, mode: "insensitive" } } : {}],
  };
  const c = decodeCursor(opts.cursor);
  const after: Prisma.ProjectWhereInput =
    c && c.length === 2 && typeof c[0] === "string" && typeof c[1] === "string"
      ? { OR: [{ name: { gt: c[0] } }, { name: c[0], id: { gt: c[1] } }] }
      : {};

  const [rows, total] = await Promise.all([
    prisma.project.findMany({
      where: { AND: [base, after] },
      relationLoadStrategy: "join",
      select: {
        id: true,
        name: true,
        description: true,
        status: true,
        endedAt: true,
        createdAt: true,
        updatedAt: true,
        magnetClientId: true,
        kind: true,
        owner: { select: { name: true } },
        departments: { select: { name: true } },
        clientAccount: {
          select: {
            businessName: true,
            clientServices: { select: { code: true, packageKey: true, billingStatus: true } },
          },
        },
        members: { select: { id: true, name: true, image: true } },
        clientUsers: { select: { id: true, name: true, image: true } },
        columns: { select: { id: true, name: true, isDone: true } },
        _count: { select: { members: true, clientUsers: true } },
      },
      orderBy: [{ name: "asc" }, { id: "asc" }],
      take: pageSize + 1,
    }),
    prisma.project.count({ where: base }),
  ]);

  const hasMore = rows.length > pageSize;
  const page = hasMore ? rows.slice(0, pageSize) : rows;
  const last = page[page.length - 1];
  const nextCursor = hasMore && last ? encodeCursor([last.name, last.id]) : null;

  const grouped = page.length
    ? await prisma.task.groupBy({
        by: ["columnId"],
        where: { projectId: { in: page.map((p) => p.id) } },
        _count: { _all: true },
      })
    : [];
  const perColumn = new Map(grouped.map((g) => [g.columnId, g._count._all]));

  const items = page.map(({ clientAccount, columns, _count, ...p }) => {
    const cols = columns.map((col) => ({ name: col.name, isDone: col.isDone, _count: { tasks: perColumn.get(col.id) ?? 0 } }));
    return {
      ...p,
      services: clientAccount?.clientServices ?? [],
      magnetBusinessName: clientAccount?.businessName ?? null,
      columns: cols,
      _count: { ..._count, tasks: cols.reduce((s, col) => s + col._count.tasks, 0) },
    };
  });
  return { items, nextCursor, total };
}
