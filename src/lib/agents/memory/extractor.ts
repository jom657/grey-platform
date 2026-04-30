import Anthropic from '@anthropic-ai/sdk'
import prisma from '@/lib/prisma'

interface ExtractedMemory {
  memoryType: 'PREFERENCE' | 'CORRECTION' | 'FACT' | 'STYLE_RULE' | 'FORBIDDEN'
  content: string
  confidence: number
}

const EXTRACTION_PROMPT = `You are a memory extraction system. Analyze the conversation excerpt below and extract any durable facts worth remembering about this client or their brand.

Memory types:
- PREFERENCE: client likes/dislikes, stylistic choices ("they prefer bullet points", "avoid emojis")
- CORRECTION: something they explicitly corrected ("don't say 'leverage', say 'use'")
- FACT: factual info about the client/brand ("they launched in 2019", "they target 25-40 year olds")
- STYLE_RULE: brand voice rules ("always write in second person", "keep paragraphs under 3 sentences")
- FORBIDDEN: topics or words to never use ("never mention competitors", "avoid the word 'cheap'")

Extract only memories that are:
1. Explicitly stated or clearly implied by the user (not inferred by the assistant)
2. Likely to be useful in future conversations
3. Not already obvious from the brand profile

Return a JSON array. If nothing worth remembering, return [].

Format: [{"memoryType": "FACT", "content": "...", "confidence": 0.9}, ...]`

export async function extractMemoriesFromConversation(conversationId: string): Promise<void> {
  const conversation = await prisma.agentConversation.findUnique({
    where: { id: conversationId },
    include: {
      agent: { select: { utilityModel: true, utilityProvider: true } },
      messages: {
        where: { role: { in: ['USER', 'ASSISTANT'] } },
        orderBy: { createdAt: 'asc' },
        take: 20,
      },
    },
  })

  if (!conversation || conversation.messages.length < 2) return

  const apiKey = process.env.ANTHROPIC_API_KEY
  if (!apiKey) return

  // Format conversation for extraction
  const excerpt = conversation.messages
    .map((m) => `${m.role}: ${m.content}`)
    .join('\n\n')

  const client = new Anthropic({ apiKey })

  let raw: string
  try {
    const response = await client.messages.create({
      model: conversation.agent.utilityModel ?? 'claude-haiku-4-5-20251001',
      max_tokens: 1024,
      messages: [
        {
          role: 'user',
          content: `${EXTRACTION_PROMPT}\n\n<conversation>\n${excerpt}\n</conversation>`,
        },
      ],
    })
    raw = response.content.find((b) => b.type === 'text')?.text ?? '[]'
  } catch {
    return
  }

  let extracted: ExtractedMemory[]
  try {
    const match = raw.match(/\[[\s\S]*\]/)
    extracted = match ? JSON.parse(match[0]) : []
  } catch {
    return
  }

  if (!Array.isArray(extracted) || extracted.length === 0) return

  // Fetch existing active memories to deduplicate
  const existing = await prisma.agentMemory.findMany({
    where: { clientId: conversation.clientId, active: true },
    select: { content: true },
  })
  const existingSet = new Set(existing.map((m) => m.content.toLowerCase().trim()))

  const toInsert = extracted.filter((m) => {
    if (!m.content || !m.memoryType) return false
    if (existingSet.has(m.content.toLowerCase().trim())) return false
    return m.confidence >= 0.5
  })

  if (toInsert.length === 0) return

  await prisma.agentMemory.createMany({
    data: toInsert.map((m) => ({
      clientId: conversation.clientId,
      agentId: conversation.agentId,
      memoryType: m.memoryType,
      content: m.content,
      confidence: m.confidence,
      sourceMessageId: conversation.messages[conversation.messages.length - 1]?.id ?? null,
    })),
  })

  console.log(`[memory-extractor] extracted ${toInsert.length} memories for conversation ${conversationId}`)
}
