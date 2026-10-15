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

// A run still QUEUED/RUNNING after this long died without updating its row
// (the sidecar gives up at 15 minutes), so it no longer blocks a new run.
export const ACTIVE_RUN_WINDOW_MS = 20 * 60_000

const activeWhere = (automationId: string) => ({
  automationId,
  status: { in: ['QUEUED' as const, 'RUNNING' as const] },
  queuedAt: { gte: new Date(Date.now() - ACTIVE_RUN_WINDOW_MS) },
})

/** Clients of this automation with a run in progress → when it was queued. */
export async function activeRunsByClient(automationId: string): Promise<Map<string, Date>> {
  const rows = await prisma.skillRun.findMany({
    where: activeWhere(automationId),
    select: { clientAccountId: true, queuedAt: true },
  })
  const out = new Map<string, Date>()
  for (const r of rows) if (r.clientAccountId) out.set(r.clientAccountId, r.queuedAt)
  return out
}

/**
 * Start a run without waiting for it. Runs take minutes (a photo run 5 to 15),
 * far longer than an HTTP request can stay open, so callers return at once and
 * the page polls the run history. One run per (automation, client) at a time.
 */
export async function startAutomationForClient(
  automationId: string,
  clientAccountId: string
): Promise<{ ok: boolean; message: string }> {
  const check = await checkClientRunnable(clientAccountId)
  if (!check.ok) return check
  const active = await prisma.skillRun.findFirst({
    where: { ...activeWhere(automationId), clientAccountId },
    select: { id: true },
  })
  if (active) return { ok: false, message: 'A run is already in progress for this client.' }
  void runAutomationForClient(automationId, clientAccountId).catch((e) =>
    console.error('[automations] background run failed', automationId, clientAccountId, e)
  )
  return { ok: true, message: "Run started. It can take several minutes; this page updates when it's done." }
}
