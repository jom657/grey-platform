import prisma from "@/lib/prisma";

// Project reads for agents (MCP search_projects / get_project). Each project
// reports its own agency (Project.agencyId): its client's, or the agency a
// client-less project belongs to. WHITE_LABEL = a partner's: never contact them.

const AGENCY = { select: { id: true, name: true, kind: true } } as const;

export async function searchProjectsForAgent(query: string, limit = 20) {
  return prisma.project.findMany({
    where: { name: { contains: query, mode: "insensitive" } },
    take: Math.min(limit, 50),
    select: {
      id: true, name: true, description: true, createdAt: true,
      clientAccountId: true,
      agency: AGENCY,
      owner: { select: { id: true, name: true, email: true } },
      _count: { select: { subprojects: true, members: true } },
    },
  });
}

export async function getProjectForAgent(projectId: string) {
  return prisma.project.findUnique({
    where: { id: projectId },
    select: {
      id: true, name: true, description: true, createdAt: true,
      ghlLocationId: true, clientAccountId: true,
      agency: AGENCY,
      owner: { select: { id: true, name: true, email: true } },
      members: { select: { id: true, name: true, email: true } },
      departments: { select: { id: true, name: true } },
      _count: { select: { subprojects: true } },
    },
  });
}
