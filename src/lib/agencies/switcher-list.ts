import prisma from "@/lib/prisma";

/** The agencies in the team's switcher, ordered as the team sidebar orders them. Team callers only. */
export function loadSwitcherAgencies() {
  return prisma.agency.findMany({
    orderBy: [{ kind: "asc" }, { name: "asc" }],
    select: { id: true, name: true },
  });
}
