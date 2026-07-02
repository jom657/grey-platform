import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { CreateProjectModal } from "@/components/project/create-project-modal";
import { ProjectsTable } from "@/components/project/projects-table";
import { isMagnetConfigured, magnetQuery } from "@/lib/magnet/db";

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
  const projects = await prisma.project.findMany({
    where: isClient
      ? { clientUsers: { some: { id: session.user.id } } }
      : {},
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
      // Services are client-owned now — read them through the linked client.
      clientAccount: {
        select: {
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
          _count: { select: { tasks: true } },
        },
      },
      _count: { select: { tasks: true, members: true, clientUsers: true } },
    },
    orderBy: { createdAt: "asc" },
  });

  // Batch-resolve linked magnet business names (read-only, single query).
  const magnetIds = projects
    .map((p) => p.magnetClientId)
    .filter((id): id is number => id != null);

  let magnetNameById = new Map<number, string>();
  if (isMagnetConfigured() && magnetIds.length > 0) {
    const rows = await magnetQuery<{ id: number; business_name: string | null }>(
      `SELECT id, business_name FROM clients WHERE id = ANY($1::int[])`,
      [magnetIds]
    );
    magnetNameById = new Map(
      rows.map((r) => [Number(r.id), r.business_name ?? `Client ${r.id}`])
    );
  }

  const projectsForTable = projects.map(({ clientAccount, ...p }) => ({
    ...p,
    services: clientAccount?.clientServices ?? [],
    magnetBusinessName: p.magnetClientId
      ? magnetNameById.get(p.magnetClientId) ?? null
      : null,
  }));

  return (
    <div className="p-6">
      <div className="mb-6 flex items-center justify-between">
        <h1 className="text-3xl font-bold">Projects</h1>
        {canManage && <CreateProjectModal />}
      </div>

      <ProjectsTable projects={projectsForTable} canManage={canManage} />
    </div>
  );
}
