import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { scopeIsWhiteLabel } from "@/lib/agencies/features";
import { getAgencyScope, projectScopeWhere } from "@/lib/agencies/scope";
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
  const projects = await prisma.project.findMany({
    where: isClient
      ? { clientUsers: { some: { id: session.user.id } } }
      : projectScopeWhere(agencyScope),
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
      // Services + the linked analytics business name come straight from the
      // local ClientAccount now — no external magnet DB call on the list.
      clientAccount: {
        select: {
          businessName: true,
          clientServices: {
            select: { code: true, packageKey: true, billingStatus: true },
          },
        },
      },
      members: { select: { id: true, name: true, image: true } },
      clientUsers: { select: { id: true, name: true, image: true } },
      columns: {
        select: {
          name: true,
          isDone: true,
          _count: { select: { tasks: true } },
        },
      },
      _count: { select: { tasks: true, members: true, clientUsers: true } },
    },
    orderBy: { createdAt: "asc" },
  });

  const projectsForTable = projects.map(({ clientAccount, ...p }) => ({
    ...p,
    services: clientAccount?.clientServices ?? [],
    magnetBusinessName: clientAccount?.businessName ?? null,
  }));

  return (
    <div className="p-6">
      <div className="mb-6 flex items-center justify-between">
        <h1 className="text-3xl font-bold">Projects</h1>
        {canManage && <CreateProjectModal defaultAgencyId={agencyScope} />}
      </div>

      <ProjectsTable projects={projectsForTable} canManage={canManage} />
    </div>
  );
}
