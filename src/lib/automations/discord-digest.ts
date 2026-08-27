import prisma from '@/lib/prisma'
import { notifyDiscord, type DiscordChannelKey } from '@/lib/notifications/discord'

// Per-client Discord digest: after a single client's run, if that client has the
// Discord toggle ON (AutomationClient.discordDigest) AND the automation has a
// digestChannel, post a one-line summary + board link to that channel.
//
// Called from BOTH the scheduled fan-out and the manual "Run now" path so the
// two behave identically. Opt-in per client (mirrors the Forum Mentions WhatsApp
// digest). Best-effort — never throws.
export async function maybeSendClientDiscordDigest(params: {
  automationId: string
  clientAccountId: string
  clientName: string
  summary: string
}): Promise<void> {
  try {
    const enrollment = await prisma.automationClient.findUnique({
      where: {
        automationId_clientAccountId: {
          automationId: params.automationId,
          clientAccountId: params.clientAccountId,
        },
      },
      select: { discordDigest: true },
    })
    if (!enrollment?.discordDigest) return

    const automation = await prisma.automation.findUnique({
      where: { id: params.automationId },
      select: { digestChannel: true },
    })
    const channel = automation?.digestChannel
    if (!channel) return

    const client = await prisma.clientAccount.findUnique({
      where: { id: params.clientAccountId },
      select: { project: { select: { id: true } } },
    })
    const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? ''
    const projectId = client?.project?.id
    const boardLink = projectId && appUrl ? `\nBoard: ${appUrl}/projects/${projectId}` : ''

    await notifyDiscord(channel as DiscordChannelKey, {
      content: `**${params.clientName}** — ${params.summary}${boardLink}`.slice(0, 1900),
    })
  } catch (err) {
    console.warn(
      `[automations] client discord digest error for ${params.clientName}:`,
      err instanceof Error ? err.message : err,
    )
  }
}
