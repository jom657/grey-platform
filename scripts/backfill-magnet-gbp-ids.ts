/**
 * One-off, idempotent backfill: push ClientAccount.gbpLocationIds to the magnet
 * `clients.gbp_location_ids` column for every linked client.
 *   npx tsx scripts/backfill-magnet-gbp-ids.ts
 */
import 'dotenv/config'
import prisma from '@/lib/prisma'
import { updateMagnetClient } from '@/lib/magnet/clients-admin'

async function main() {
  const accounts = await prisma.clientAccount.findMany({
    // Magnet's own clients only: an agency's ids go through pushAgencyGbpIds, which
    // names the agency's login for the loader first.
    where: { magnetClientId: { not: null }, gbpLocationIds: { not: null }, agencyId: 'agency_magnet' },
    select: { businessName: true, magnetClientId: true, gbpLocationIds: true },
  })
  let done = 0
  for (const a of accounts) {
    if (a.magnetClientId == null) continue
    try {
      await updateMagnetClient(a.magnetClientId, { gbp_location_ids: a.gbpLocationIds })
      done++
    } catch (e) {
      console.error(`failed ${a.businessName} (${a.magnetClientId})`, e)
    }
  }
  console.log(`Updated ${done} of ${accounts.length} client(s).`)
}

main()
  .catch((e) => {
    console.error(e)
    process.exitCode = 1
  })
  .finally(() => prisma.$disconnect())
