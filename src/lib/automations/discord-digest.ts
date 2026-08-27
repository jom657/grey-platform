import prisma from '@/lib/prisma'
import { notifyDiscord, type DiscordChannelKey } from '@/lib/notifications/discord'

// Whether an automation uses the per-client Discord digest. Forum Mentions uses
// a per-client WhatsApp digest instead, so it's excluded — every OTHER automation
// with a Discord channel opts in. Keep in sync with the UI toggle derivation in
// AutomationDetailTabs (perClientChannel).
export function usesPerClientDiscord(a: { key: string; digestChannel: string | null }): boolean {
  return !!a.digestChannel && a.key !== 'forum-mentions'
}

// Per-client Discord digest: after a single client's run, post a one-line
// summary + board link to the automation's Discord channel — UNLESS the client
// has explicitly turned their Discord toggle OFF (discordDigest is ON by
// default). Only applies to Discord-channel automations (never Forum Mentions).
//
// Called from BOTH the scheduled fan-out and the manual "Run now" path so the
// two behave identically. Best-effort — never throws.
export async function maybeSendClientDiscordDigest(params: {
  automationId: string
  clientAccountId: string
  clientName: string
  summary: string
}): Promise<void> {
  try {
    const automation = await prisma.automation.findUnique({
      where: { id: params.automationId },
      select: { key: true, digestChannel: true },
    })
    if (!automation || !usesPerClientDiscord(automation)) return
    const channel = automation.digestChannel as string

    const enrollment = await prisma.automationClient.findUnique({
      where: {
        automationId_clientAccountId: {
          automationId: params.automationId,
          clientAccountId: params.clientAccountId,
        },
      },
      select: { discordDigest: true },
    })
    // Opt-out: send unless the client explicitly turned it off. A missing row
    // (never enrolled/toggled) counts as ON.
    if (enrollment?.discordDigest === false) return

    const client = await prisma.clientAccount.findUnique({
      where: { id: params.clientAccountId },
      select: { project: { select: { id: true } } },
    })
    const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? ''
    const projectId = client?.project?.id

    // Deep-link straight to THIS run's "📋 Monthly Report" task so the reader can
    // open the full report + data in one click (the task modal opens from
    // /projects/<p>/<sp>?taskId=<t>). Fall back to the project board, then omit.
    let reportLine = ''
    if (projectId && appUrl) {
      const reportTask = await prisma.task.findFirst({
        where: { projectId, title: { contains: 'Monthly Report', mode: 'insensitive' } },
        orderBy: { createdAt: 'desc' },
        select: { id: true, subprojectId: true },
      })
      reportLine = reportTask
        ? `\n\n📋 Full report & data → ${appUrl}/projects/${projectId}/${reportTask.subprojectId}?taskId=${reportTask.id}`
        : `\n\n📋 Full report & data on the board → ${appUrl}/projects/${projectId}`
    }

    // Business name as a Discord heading so it's a clear visual anchor in a busy
    // channel, followed by the sidecar's compact per-section status block, then a
    // one-click link to the detailed report. Cap under Discord's 2000-char limit.
    const content = `## ${params.clientName}\n${params.summary.trim()}${reportLine}`.slice(0, 1900)
    await notifyDiscord(channel as DiscordChannelKey, { content })
  } catch (err) {
    console.warn(
      `[automations] client discord digest error for ${params.clientName}:`,
      err instanceof Error ? err.message : err,
    )
  }
}
