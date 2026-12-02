import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { scopeIsWhiteLabel } from "@/lib/agencies/features";
import { getAgencyScope, projectScopeWhere } from "@/lib/agencies/scope";
import { listProjectsPage } from "@/lib/projects/list-page";
import { CompanyOnlyPage } from "@/components/shared/CompanyOnlyPage";
import { CreateProjectModal } from "@/components/project/create-project-modal";
import { ProjectsTable } from "@/components/project/projects-table";

export default async function ProjectsPage() {
  const session = await auth();

  if (!session?.user) {
    return null;
  }

  const currentUser = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { role: true },
  });

  const canManage =
    currentUser?.role === "ADMIN" || currentUser?.role === "MANAGER";
  const isClient = currentUser?.role === "CLIENT";

  // Every team role (ADMIN/MANAGER/MEMBER) sees the full project list.
  // CLIENT users stay scoped to the projects they're explicitly linked to.
  // Services + the linked analytics business name come from the local
  // ClientAccount now — the list no longer makes an external magnet DB call,
  // which was the main source of the slow render under cross-region latency.
  const agencyScope = await getAgencyScope();
  // Only the list: a single project stays open, since Analytics and Automations
  // link to it and it holds the client's WhatsApp and analytics links.
  if (await scopeIsWhiteLabel(agencyScope)) return <CompanyOnlyPage />;
  const first = await listProjectsPage({
    where: isClient ? { clientUsers: { some: { id: session.user.id } } } : projectScopeWhere(agencyScope),
  });

  // Filter choices cover every department and team member, not just the loaded page.
  // Clients never get the team list; their (small) table derives choices from its rows.
  const filterOptions = isClient
    ? null
    : {
        departments: (await prisma.department.findMany({ select: { name: true }, orderBy: { name: "asc" } })).map((d) => d.name),
        members: await prisma.user.findMany({
          where: { role: { in: ["ADMIN", "MANAGER", "MEMBER"] }, isActive: true },
          select: { id: true, name: true, image: true },
          orderBy: [{ name: "asc" }, { id: "asc" }],
        }),
      };

  return (
    <div className="p-6">
      <div className="mb-6 flex items-center justify-between">
        <h1 className="text-3xl font-bold">Projects</h1>
        {canManage && <CreateProjectModal defaultAgencyId={agencyScope} />}
      </div>

      <ProjectsTable
        projects={first.items}
        initialNextCursor={first.nextCursor}
        initialTotal={first.total}
        filterOptions={filterOptions}
        canManage={canManage}
      />
    </div>
  );
}
