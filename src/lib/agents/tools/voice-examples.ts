import prisma from '@/lib/prisma'
import type { ToolDefinition } from './types'

// Returns past artifacts saved for this client so the model can match the
// client's voice/tone/cadence when drafting new content of the same type.
// Prefers entries that have userEdits (final approved voice) and falls back
// to recency.
export const getVoiceExamples: ToolDefinition = {
  name: 'getVoiceExamples',
  description:
    "Fetch the client's past content of a given type (e.g. social_post, email_copy) so you can match their voice and cadence when drafting new content. Call this BEFORE drafting any content for the client when the contentType has saved examples. Returns the body of each example.",
  requiresConfirm: false,
  parameters: {
    type: 'object',
    properties: {
      contentType: {
        type: 'string',
        description:
          'The kind of content to fetch examples of (e.g. social_post, email_copy, blog_post, ad_copy, landing_page_copy, sms_text, or any custom type).',
      },
      limit: {
        type: 'integer',
        description: 'Max examples to return (default 5, max 10)',
      },
    },
    required: ['contentType'],
  },
  handler: async (args, ctx) => {
    const contentType = String(args.contentType ?? '').trim()
    if (!contentType) throw new Error('contentType is required')
    const limit = Math.min(Math.max(Number(args.limit ?? 5), 1), 10)

    const rows = await prisma.contentOutput.findMany({
      where: { clientId: ctx.clientId, contentType },
      orderBy: { createdAt: 'desc' },
      take: limit,
      select: {
        id: true,
        title: true,
        body: true,
        userEdits: true,
        createdAt: true,
      },
    })

    if (rows.length === 0) {
      return {
        summary: `No saved "${contentType}" examples for this client yet. Draft from scratch using the agency tone and any active style memories.`,
        data: { examples: [] },
      }
    }

    const examples = rows.map((r) => ({
      id: r.id,
      title: r.title,
      // Prefer the user-edited (final approved) version when available.
      body: r.userEdits ?? r.body ?? '',
    }))

    const lines = examples.map(
      (e, i) => `[${i + 1}] ${e.title}\n---\n${e.body}\n---`,
    )

    return {
      summary: `Found ${examples.length} past "${contentType}" example(s). Match this voice and cadence:\n\n${lines.join('\n\n')}`,
      data: { examples, contentType },
    }
  },
}
