import prisma from "@/lib/prisma";
import { automationFeature } from "@/lib/agencies/constants";
import { clientHasFeature } from "@/lib/agencies/features";

/**
 * Switch a client on or off for an automation, by the automation's key. Team only: the portal
 * calls it for team viewers. Switching on needs the feature on for the client's agency. Rows are
 * never deleted.
 */
export async function setEnrollment(
  automationKey: string,
  clientAccountId: string,
  enabled: boolean,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const automation = await prisma.automation.findUnique({ where: { key: automationKey }, select: { id: true } });
  if (!automation) return { ok: false, error: "Not found" };
  if (enabled && !(await clientHasFeature(clientAccountId, automationFeature(automationKey)))) {
    return { ok: false, error: "This isn't turned on for this client's agency." };
  }
  await prisma.automationClient.upsert({
    where: { automationId_clientAccountId: { automationId: automation.id, clientAccountId } },
    create: { automationId: automation.id, clientAccountId, enabled },
    update: { enabled },
  });
  return { ok: true };
}
