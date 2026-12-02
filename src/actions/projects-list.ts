"use server";

import { auth } from "@/lib/auth";
import { scopeIsWhiteLabel } from "@/lib/agencies/features";
import { getAgencyScope, projectScopeWhere } from "@/lib/agencies/scope";
import { listProjectsPage, type ProjectFilters } from "@/lib/projects/list-page";

/**
 * One page of the Projects list (50, keyset on name then id) with optional name search.
 * Same access rules as before: clients see only the projects they're linked to, the
 * team sees all (narrowed by the agency switcher, which is display only).
 */
export async function loadProjectsPage(
  opts: { cursor?: string | null; q?: string | null; filters?: ProjectFilters } = {},
) {
  const none = { items: [], nextCursor: null as string | null, total: 0 };
  const session = await auth();
  if (!session?.user) return none;

  const isClient = session.user.role === "CLIENT";
  const agencyScope = await getAgencyScope();
  if (await scopeIsWhiteLabel(agencyScope)) return none;

  return listProjectsPage({
    where: isClient ? { clientUsers: { some: { id: session.user.id } } } : projectScopeWhere(agencyScope),
    q: opts.q,
    filters: opts.filters,
    cursor: opts.cursor,
  });
}

export type ProjectsPage = Awaited<ReturnType<typeof loadProjectsPage>>;
