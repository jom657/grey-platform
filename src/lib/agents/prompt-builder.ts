import type { Agent, Client, AgentMemory } from '@prisma/client'
import type { RagChunk } from './retrieval/rag'

export function buildSystemPrompt(params: {
  agent: Agent
  client: Client
  ragChunks?: RagChunk[]
  memories?: AgentMemory[]
}): string {
  const { agent, client, ragChunks = [], memories = [] } = params
  const parts: string[] = []

  // Core agent identity + system prompt
  parts.push(`# ${agent.name} — ${agent.role}\n\n${agent.systemPrompt}`)

  // Client brand context
  const brand: string[] = [`## Client: ${client.name}`]
  if (client.slogan) brand.push(`Tagline: ${client.slogan}`)
  if (client.description) brand.push(`About: ${client.description}`)
  if (client.websiteUrl) brand.push(`Website: ${client.websiteUrl}`)
  if (client.toneOfVoice) brand.push(`Tone of Voice:\n${client.toneOfVoice}`)
  if (client.targetAudience) brand.push(`Target Audience:\n${client.targetAudience}`)
  if (client.forbiddenTopics.length > 0)
    brand.push(`Topics to never mention: ${client.forbiddenTopics.join(', ')}`)
  parts.push(brand.join('\n'))

  // Injected memories
  if (memories.length > 0) {
    const memLines = memories.map((m) => `- [${m.memoryType}] ${m.content}`)
    parts.push(`## Known facts about this client\n${memLines.join('\n')}`)
  }

  // RAG-retrieved knowledge
  if (ragChunks.length > 0) {
    const chunkBlocks = ragChunks.map(
      (c) => `### Source: ${c.title}\n${c.content}`
    )
    parts.push(`## Relevant Knowledge Base Excerpts\n${chunkBlocks.join('\n\n')}`)
  }

  return parts.join('\n\n')
}
