import type { ClientAccount } from "@prisma/client";
import prisma from "@/lib/prisma";
import { idFieldsOf, syncClientDataSourceIds } from "@/lib/platform/data-source-ids";
import { syncClientAccountToMagnet } from "@/lib/clients/sync-magnet";
import { afterClientCreated } from "@/lib/clients/post-create";
import { backfillNewSources } from "@/lib/analytics-store/backfill-kick";
import type { ClientAccountCreate } from "@/lib/clients/schema";

// The one write path for a new ClientAccount, shared by the team's createClientAccount and the
// agency portal's createPortalClient: the row (with its GBP / LSA ids in ClientDataSourceId, in the
// same transaction), then the Vaultwarden collection and Drive folder. The caller has already
// authorized and chosen the agency.
export async function createClientRecord(
  parsed: ClientAccountCreate,
  // syncMagnet: false skips the magnet warehouse push (the portal never uses the magnet database).
  opts: { syncMagnet?: boolean } = {}
): Promise<ClientAccount> {
  const idFields = idFieldsOf(parsed);
  const created = idFields
    ? await prisma.$transaction(async (tx) => {
        const row = await tx.clientAccount.create({ data: parsed });
        await syncClientDataSourceIds(tx, row.id, idFields);
        return row;
      })
    : await prisma.clientAccount.create({ data: parsed });
  afterClientCreated(created.id);
  if (idFields) backfillNewSources();
  if (opts.syncMagnet !== false) await syncClientAccountToMagnet(created);
  return created;
}
