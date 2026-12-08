// Reads every agency with the unscoped client (prisma), so it MUST stay team-gated: call it only
// for a team user (the dashboard layout's isTeam, the portal layout's viewer === "team"), never
// for an agency user or a client.
import prisma from "@/lib/prisma";

/** The agencies in the team's switcher, ordered as the team sidebar orders them. Team callers only. */
export function loadSwitcherAgencies() {
  return prisma.agency.findMany({
    orderBy: [{ kind: "asc" }, { name: "asc" }],
    select: { id: true, name: true },
  });
}
