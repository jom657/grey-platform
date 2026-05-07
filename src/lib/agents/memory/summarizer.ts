import Anthropic from '@anthropic-ai/sdk'
import prisma from '@/lib/prisma'

const SUMMARIZE_PROMPT = `You are a conversation summarizer. Condense the conversation history below into a concise summary that preserves:
- Key decisions and outcomes
- Important facts and context established
- Any corrections or preferences expressed
- The state of ongoing work

Write in past tense, third person. Be brief — aim for 100-200 words. Do not include pleasantries or filler.`

const SUMMARIZE_THRESHOLD = 30 // messages before triggering summarization

export async function summarizeConversationIfNeeded(conversationId: string): Promise<void> {
  const conversation = await prisma.agentConversation.findUnique({
    where: { id: conversationId },
    include: {
      agent: { select: { utilityModel: true } },
      messages: {
        where: { role: { in: ['USER', 'ASSISTANT'] } },
        orderBy: { createdAt: 'asc' },
      },
    },
  })

  if (!conversation) return

  const messages = conversation.messages
  if (messages.length < SUMMARIZE_THRESHOLD) return

  // Find messages not yet covered by existing summary
  const summaryUpToId = conversation.summaryUpToMessageId
  const summaryUpToIndex = summaryUpToId
    ? messages.findIndex((m) => m.id === summaryUpToId)
    : -1

  // Only summarize messages older than the last 10
  const unsummarizedEnd = messages.length - 10
  const startIndex = summaryUpToIndex + 1

  if (unsummarizedEnd <= startIndex) return

  const toSummarize = messages.slice(startIndex, unsummarizedEnd)
  if (toSummarize.length < 10) return

  const apiKey = process.env.ANTHROPIC_API_KEY
  if (!apiKey) return

  const excerpt = toSummarize
    .map((m) => `${m.role}: ${m.content}`)
    .join('\n\n')

  const client = new Anthropic({ apiKey })

  let newSummaryPart: string
  try {
    const response = await client.messages.create({
      model: conversation.agent.utilityModel ?? 'claude-haiku-4-5-20251001',
      max_tokens: 512,
      messages: [
        {
          role: 'user',
          content: `${SUMMARIZE_PROMPT}\n\n<conversation>\n${excerpt}\n</conversation>`,
        },
      ],
    })
    newSummaryPart = response.content.find((b) => b.type === 'text')?.text ?? ''
  } catch {
    return
  }

  if (!newSummaryPart.trim()) return

  // Combine with any existing summary
  const combinedSummary = conversation.summary
    ? `${conversation.summary}\n\n---\n\n${newSummaryPart.trim()}`
    : newSummaryPart.trim()

  const lastSummarized = toSummarize[toSummarize.length - 1]

  await prisma.agentConversation.update({
    where: { id: conversationId },
    data: {
      summary: combinedSummary,
      summaryUpToMessageId: lastSummarized.id,
    },
  })

  console.log(`[summarizer] summarized ${toSummarize.length} messages for conversation ${conversationId}`)
}
