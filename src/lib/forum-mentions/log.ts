import prisma from '@/lib/prisma'
import { mirrorToSheet } from './sheet-mirror'

export interface LogInput {
  clientAccountId: string
  platform: 'REDDIT' | 'FACEBOOK_GROUP'
  threadUrl: string
  snippet: string
  service?: string
  city?: string
  query?: string
}

// Already-seen thread URLs (for dedup) + a services/city hint parsed from the
// hub row so the sidecar can build queries without re-reading aiContext.
export async function listForumMentions(clientAccountId: string): Promise<{
  seenUrls: string[]
  services: string | null
  city: string | null
}> {
  const [rows, client] = await Promise.all([
    prisma.forumMention.findMany({
      where: { clientAccountId },
      select: { threadUrl: true },
    }),
    prisma.clientAccount.findUnique({
      where: { id: clientAccountId },
      select: { services: true, serviceArea: true, address: true },
    }),
  ])
  return {
    seenUrls: rows.map((r) => r.threadUrl),
    services: client?.services ?? null,
    city: client?.serviceArea ?? client?.address ?? null,
  }
}

// Insert a mention. The unique constraint (clientAccountId, threadUrl) is the
// dedup guarantee: a duplicate insert throws P2002, which we swallow and report
// as isNew=false. Only genuinely-new rows are mirrored to the sheet.
export async function logForumMention(input: LogInput): Promise<{ isNew: boolean; id: string }> {
  try {
    const row = await prisma.forumMention.create({
      data: {
        clientAccountId: input.clientAccountId,
        platform: input.platform,
        threadUrl: input.threadUrl,
        snippet: input.snippet,
        service: input.service ?? null,
        city: input.city ?? null,
        query: input.query ?? null,
      },
      select: { id: true },
    })
    await mirrorToSheet(input.clientAccountId, input)
    return { isNew: true, id: row.id }
  } catch (e) {
    if ((e as { code?: string }).code === 'P2002') {
      return { isNew: false, id: '' }
    }
    throw e
  }
}
