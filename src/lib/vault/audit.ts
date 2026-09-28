import type { VaultAction } from "@prisma/client";
import prisma from "@/lib/prisma";

export type VaultSource = "ui" | "api" | "mcp" | "system";

/** Who did what to which vault item. Never stores a secret; never throws. */
export async function recordVaultAudit(a: {
  action: VaultAction;
  role: string;
  source: VaultSource;
  userId?: string | null;
  vaultItemId?: string | null;
  collectionName?: string | null;
  projectId?: string | null;
  sectionKey?: string | null;
  rowId?: string | null;
  vaultEntryId?: string | null;
}): Promise<void> {
  try {
    await prisma.vaultAudit.create({ data: { ...a, userId: a.userId ?? null } });
  } catch (err) {
    console.error("[vault] audit write failed:", (err as Error).message);
  }
}
