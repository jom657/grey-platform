// The one place an agency record is made: the team's admin page (src/actions/agencies.ts) and the
// team agent MCP (create_agency) both call it, so the name check and the defaults can't drift.
import prisma from '@/lib/prisma'
import { DEFAULT_AGENCY_FEATURES } from '@/lib/agencies/constants'
import { queueAgencyDriveFolder } from '@/lib/agencies/drive-folders'
import { defaultFeaturesForNewAgency } from '@/lib/agency-agents/launch'

const DUPLICATE = 'An agency with that name already exists'
const clean = (v: string | null | undefined): string | null => v?.trim() || null

/**
 * A WHITE_LABEL agency with the default features and its Drive folder queued. Never sets the client
 * reply-to address (the agency or the team adds it in Settings). The name is checked in any case.
 * Callers do their own auth and revalidation.
 */
export async function createAgencyRecord(input: {
  name: string
  brandName?: string
  reportEmail?: string | null
}): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  const name = clean(input.name)
  if (!name) return { ok: false, error: 'Agency name is required' }
  if (await prisma.agency.findFirst({ where: { name: { equals: name, mode: 'insensitive' } }, select: { id: true } })) {
    return { ok: false, error: DUPLICATE }
  }
  try {
    const agency = await prisma.agency.create({
      data: {
        name,
        brandName: clean(input.brandName) ?? name,
        reportEmail: clean(input.reportEmail),
        kind: 'WHITE_LABEL',
        features: await defaultFeaturesForNewAgency([...DEFAULT_AGENCY_FEATURES]),
      },
    })
    queueAgencyDriveFolder(agency.id)
    return { ok: true, id: agency.id }
  } catch (e) {
    if ((e as { code?: string }).code === 'P2002') return { ok: false, error: DUPLICATE }
    throw e
  }
}
