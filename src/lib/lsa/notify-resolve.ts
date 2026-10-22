import prisma from "@/lib/prisma";
import { magnetQuery, isMagnetConfigured } from "@/lib/magnet/db";

/**
 * Resolve an LSA customer id to the MagnetOS project id whose linked magnet
 * client owns that id AND has a WhatsApp group. Returns null (silent skip) when
 * anything in the chain is missing. Comma-aware: the magnet `clients`
 * `lsa_customer_id` column can hold "111,222".
 */
export async function resolveProjectForLsaCustomer(
  lsaCustomerId: string
): Promise<string | null> {
  if (!isMagnetConfigured()) return null;
  const id = lsaCustomerId.trim();
  if (!id) return null;

  const rows = await magnetQuery<{ id: number }>(
    "SELECT id FROM clients WHERE $1 = ANY(string_to_array(replace(lsa_customer_id, ' ', ''), ',')) ORDER BY (client_status = false) ASC, id ASC LIMIT 1",
    [id]
  );
  const magnetClientId = rows[0]?.id;
  if (magnetClientId == null) return null;

  const project = await prisma.project.findFirst({
    where: { magnetClientId },
    select: { id: true, whatsappGroup: { select: { id: true } } },
  });
  if (!project || !project.whatsappGroup) return null;
  return project.id;
}
