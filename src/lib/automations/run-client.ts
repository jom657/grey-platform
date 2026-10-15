import prisma from '@/lib/prisma'

/**
 * Run one automation's skill for ONE client, right now (ignores enrollment,
 * enabled and schedule). Shared by the Automations "Run" button and Tools pages.
 * No auth check here: callers check first. Safe to call without awaiting (no
 * request APIs), so long runs can continue after the HTTP request ends.
 */

export async function checkClientRunnable(
  clientAccountId: string
): Promise<{ ok: true; businessName: string } | { ok: false; message: string }> {
  const client = await prisma.clientAccount.findUnique({
    where: { id: clientAccountId },
    select: { businessName: true, aiContext: true, status: true },
  })
  if (!client) return { ok: false, message: 'Client not found.' }
  // Cancelled (ARCHIVED) clients are excluded from runs everywhere — the
  // scheduled fan-out filters them out, and this guards the manual path too.
  if (client.status !== 'ACTIVE') {
    return { ok: false, message: 'This client is cancelled and is excluded from automation runs.' }
  }
  if (!client.aiContext || !client.aiContext.trim()) {
    return { ok: false, message: 'This client has no AI Context to run against.' }
  }
  return { ok: true, businessName: client.businessName }
}

export async function runAutomationForClient(
  automationId: string,
  clientAccountId: string
): Promise<{ ok: boolean; message: string }> {
  const check = await checkClientRunnable(clientAccountId)
  if (!check.ok) return check
  const automation = await prisma.automation.findUniqueOrThrow({
    where: { id: automationId },
    select: { skillId: true, input: true, skill: { select: { name: true } } },
  })
  // Dynamic import keeps the heavy executor chain out of this module's load path.
  const { runClientOnce } = await import('@/lib/automations/scheduler')
  const r = await runClientOnce({
    skillId: automation.skillId,
    skillName: automation.skill.name,
    baseInput: (automation.input ?? {}) as Record<string, unknown>,
    clientAccountId,
    clientName: check.businessName,
    automationId,
  })
  // Same per-client Discord digest as the scheduled run — opt-in per client via
  // the Clients tab toggle, so "Run now" and the schedule behave identically.
  const { maybeSendClientDiscordDigest } = await import('@/lib/automations/discord-digest')
  await maybeSendClientDiscordDigest({
    automationId,
    clientAccountId,
    clientName: check.businessName,
    summary: r.summary,
  })
  return { ok: r.ok, message: r.summary }
}
