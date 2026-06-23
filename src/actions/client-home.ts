"use server";

import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";

export interface ClientProjectLite {
  id: string;
  name: string;
}

// Projects the current CLIENT can file requests against (drives the
// "Request work" launcher in the dashboard header). Empty for non-clients /
// unlinked users.
export async function getClientProjectsLite(): Promise<ClientProjectLite[]> {
  const session = await auth();
  if (!session?.user?.id) return [];
  return prisma.project.findMany({
    where: { clientUsers: { some: { id: session.user.id } } },
    select: { id: true, name: true },
    orderBy: { name: "asc" },
  });
}
