import prisma from "@/lib/prisma";

/**
 * Cancelled-client lockdown helpers. A client is "cancelled" when its
 * ClientAccount.status is ARCHIVED. Everything keys off this single flag so the
 * lockdown is fully reversible — flip the client back to ACTIVE and every gate
 * lets work through again. No project with a null clientAccount is ever locked
 * (internal/team projects have no client).
 */

export interface ProjectClientStatus {
  clientAccountId: string | null;
  businessName: string | null;
  cancelled: boolean;
}

/** Resolve a project's linked client status. `cancelled` is true only when a
 * client is linked AND it's ARCHIVED. */
export async function getProjectClientStatus(
  projectId: string
): Promise<ProjectClientStatus> {
  const p = await prisma.project.findUnique({
    where: { id: projectId },
    select: { clientAccount: { select: { id: true, status: true, businessName: true } } },
  });
  const acct = p?.clientAccount ?? null;
  return {
    clientAccountId: acct?.id ?? null,
    businessName: acct?.businessName ?? null,
    cancelled: acct?.status === "ARCHIVED",
  };
}

/** True when a project's linked client is cancelled (ARCHIVED). Projects with no
 * linked client are never cancelled. */
export async function isProjectClientCancelled(projectId: string): Promise<boolean> {
  return (await getProjectClientStatus(projectId)).cancelled;
}

/** True when a specific client account is cancelled (ARCHIVED). Unknown id →
 * false (don't block work we can't attribute). */
export async function isClientAccountCancelled(clientAccountId: string): Promise<boolean> {
  const a = await prisma.clientAccount.findUnique({
    where: { id: clientAccountId },
    select: { status: true },
  });
  return a?.status === "ARCHIVED";
}
