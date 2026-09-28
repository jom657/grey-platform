import prisma from "@/lib/prisma";
import { ensureCollection } from "@/lib/vault/bridge";
import { clientCollectionName, isVaultConfigured } from "@/lib/vault/config";

/**
 * The client's `Clients/<Business Name>` collection, created on first need and
 * linked by Vaultwarden id (renames in Vaultwarden don't break it). null when
 * the vault isn't configured.
 */
export async function ensureClientVaultCollection(
  clientAccountId: string
): Promise<{ name: string; vaultCollectionId: string } | null> {
  if (!isVaultConfigured()) return null;
  const existing = await prisma.vaultCollection.findUnique({
    where: { clientAccountId },
    select: { name: true, vaultCollectionId: true },
  });
  if (existing) return existing;
  const client = await prisma.clientAccount.findUnique({ where: { id: clientAccountId }, select: { businessName: true } });
  if (!client) throw new Error(`Client ${clientAccountId} not found`);
  const col = await ensureCollection(clientCollectionName(client.businessName));
  const row = await prisma.vaultCollection.upsert({
    where: { clientAccountId },
    create: { clientAccountId, name: col.name, vaultCollectionId: col.id },
    update: { name: col.name, vaultCollectionId: col.id },
  });
  return { name: row.name, vaultCollectionId: row.vaultCollectionId };
}
