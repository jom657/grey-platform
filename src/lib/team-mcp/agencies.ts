// Raw prisma for the platform-only `Agency` row, for the team agent MCP's agency tools (the *-tools.ts
// files may not import prisma). The caller has already passed assertAgency. Selects only what a tool may
// return: never a start-form token or hash, a login, or a connection.
import prisma from '@/lib/prisma'
import { agencyPlaybookSchema, PLAYBOOK_NO_STAMP, type AgencyPlaybook } from '@/lib/agencies/playbook'

export type TeamAgencyView = {
  id: string
  name: string
  brandName: string
  reportEmail: string | null
  replyToEmail: string | null
  features: string[]
  hasStartFormLink: boolean
  playbook: AgencyPlaybook | null
  /** The playbook's own updatedAt, or "none" when nothing is stored or it has no stamp; update_agency_info takes it as expectedUpdatedAt. */
  playbookUpdatedAt: string
}

export async function readAgencyForTeam(agencyId: string): Promise<TeamAgencyView | null> {
  const row = await prisma.agency.findUnique({
    where: { id: agencyId },
    select: {
      id: true,
      name: true,
      brandName: true,
      reportEmail: true,
      replyToEmail: true,
      features: true,
      agentPlaybook: true,
      intakeLink: { select: { id: true } },
    },
  })
  if (!row) return null
  const parsed = row.agentPlaybook ? agencyPlaybookSchema.safeParse(row.agentPlaybook) : null
  return {
    id: row.id,
    name: row.name,
    brandName: row.brandName,
    reportEmail: row.reportEmail,
    replyToEmail: row.replyToEmail,
    features: row.features,
    hasStartFormLink: row.intakeLink !== null,
    playbook: parsed?.success ? parsed.data : null,
    playbookUpdatedAt: (parsed?.success ? parsed.data.updatedAt : undefined) ?? PLAYBOOK_NO_STAMP,
  }
}
