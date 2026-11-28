import prisma from '@/lib/prisma'
import { sendSystemMessageToProject } from '@/lib/whatsapp/agent-send'

const MAX_LISTED = 10
const TITLE_LEN = 90
const MAX_BODY = 4000

type DigestMention = { snippet: string; threadUrl: string; platform: string }

function title(snippet: string): string {
  const clean = snippet.replace(/\s+/g, ' ').trim()
  return clean.length > TITLE_LEN ? `${clean.slice(0, TITLE_LEN - 1)}…` : clean
}

// Build the WhatsApp lead digest for a client from its newly-found threads.
// Lists the first MAX_LISTED with a "…and N more" overflow, capped at 4000 chars.
export function formatLeadDigest(clientName: string, mentions: DigestMention[]): string {
  const n = mentions.length
  const header = `🔎 ${n} new local lead${n === 1 ? '' : 's'} for ${clientName}`
  const shown = mentions.slice(0, MAX_LISTED)
  const lines = shown.map((m, i) => `${i + 1}. "${title(m.snippet)}"\n   ${m.threadUrl}`)
  const overflow = n > MAX_LISTED ? [`\n…and ${n - MAX_LISTED} more in the portal`] : []
  const body = [header, '', ...lines, ...overflow].join('\n')
  return body.length > MAX_BODY ? body.slice(0, MAX_BODY) : body
}

// Engine hook: after a client's run, if the client opted in AND has a linked
// project with a WhatsApp group, send a digest of the threads logged during
// this run (status NEW, foundAt > since). Best-effort — never throws.
export async function maybeSendLeadDigest(params: {
  automationId: string
  clientAccountId: string
  clientName: string
  since: Date
}): Promise<void> {
  try {
    const enrollment = await prisma.automationClient.findUnique({
      where: {
        automationId_clientAccountId: {
          automationId: params.automationId,
          clientAccountId: params.clientAccountId,
        },
      },
      select: { whatsappDigest: true },
    })
    if (!enrollment?.whatsappDigest) return

    const client = await prisma.clientAccount.findUnique({
      where: { id: params.clientAccountId },
      select: { project: { select: { id: true } } },
    })
    const projectId = client?.project?.id
    if (!projectId) return

    const mentions = await prisma.forumMention.findMany({
      where: {
        clientAccountId: params.clientAccountId,
        status: 'NEW',
        foundAt: { gt: params.since },
      },
      orderBy: { foundAt: 'desc' },
      select: { id: true, snippet: true, threadUrl: true, platform: true },
    })
    if (mentions.length === 0) return

    const body = formatLeadDigest(params.clientName, mentions)
    const res = await sendSystemMessageToProject({ projectId, body })
    if (res.ok) {
      // Mark these threads as delivered so the inbox can show a "Sent" badge
      // and they're not re-sent by a manual bulk send.
      await prisma.forumMention.updateMany({
        where: { id: { in: mentions.map((m) => m.id) } },
        data: { whatsappSentAt: new Date() },
      })
    } else if (res.code !== 'NO_GROUP' && res.code !== 'WRONG_PROVIDER') {
      // NO_GROUP / WRONG_PROVIDER are expected no-ops (unlinked client, local dev).
      console.warn(
        `[automations] lead digest send failed for ${params.clientName}: ${res.error}`,
      )
    }
  } catch (err) {
    console.warn(
      `[automations] lead digest error for ${params.clientName}:`,
      err instanceof Error ? err.message : err,
    )
  }
}
