import { sidecarText } from '@/lib/agents/skills/sidecar-text'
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

  const excerpt = toSummarize
    .map((m) => `${m.role}: ${m.content}`)
    .join('\n\n')

  // Claude on the sidecar (subscription), never the API; a failure just skips this pass.
  let newSummaryPart: string
  try {
    newSummaryPart = await sidecarText({ label: 'agent-summary', system: SUMMARIZE_PROMPT, user: `<conversation>\n${excerpt}\n</conversation>` })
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
