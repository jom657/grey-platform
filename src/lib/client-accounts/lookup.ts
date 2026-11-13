import prisma from '@/lib/prisma'

export type ClientAccountForAutomation = {
  clientAccountId: string
  businessName: string
  website: string | null
  projectId: string | null
  clientDrive: string | null
  agency: { id: string; name: string; kind: 'HOUSE' | 'WHITE_LABEL' }
}

// Deterministic clientAccountId → { website, projectId, drive } resolver for
// automation sidecar prompts (e.g. Website Monthly Maintenance). Read-only.
export async function getClientAccountForAutomation(
  clientAccountId: string,
): Promise<ClientAccountForAutomation> {
  const row = await prisma.clientAccount.findUnique({
    where: { id: clientAccountId },
    select: {
      businessName: true,
      website: true,
      clientDrive: true,
      project: { select: { id: true } },
      agency: { select: { id: true, name: true, kind: true } },
    },
  })
  if (!row) throw new Error('ClientAccount not found')
  const website = row.website && row.website.trim().length > 0 ? row.website.trim() : null
  return {
    clientAccountId,
    businessName: row.businessName,
    website,
    projectId: row.project?.id ?? null,
    clientDrive: row.clientDrive ?? null,
    agency: row.agency,
  }
}
