import type { Agent, Client, AgentMemory } from '@prisma/client'
import type { RagChunk } from './retrieval/rag'

export interface VoiceLibraryStat {
  contentType: string
  count: number
}

export function buildSystemPrompt(params: {
  agent: Agent
  client: Client
  ragChunks?: RagChunk[]
  memories?: AgentMemory[]
  voiceLibrary?: VoiceLibraryStat[]
}): string {
  const { agent, client, ragChunks = [], memories = [], voiceLibrary = [] } = params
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

  // Voice library hint — tells the agent which contentTypes have saved
  // examples so it knows when to call the `getVoiceExamples` tool.
  if (voiceLibrary.length > 0) {
    const lines = voiceLibrary
      .map((v) => `- ${v.contentType} (${v.count} example${v.count === 1 ? '' : 's'})`)
      .join('\n')
    parts.push(
      `## Voice Library\n` +
      `This client has past content saved in the library. Before drafting any new content of these types, call the \`getVoiceExamples\` tool to load the past examples and match the client's voice and cadence:\n${lines}`
    )
  }

  // RAG-retrieved knowledge
  if (ragChunks.length > 0) {
    const chunkBlocks = ragChunks.map(
      (c) => `### Source: ${c.title}\n${c.content}`
    )
    parts.push(`## Relevant Knowledge Base Excerpts\n${chunkBlocks.join('\n\n')}`)
  }

  // For built-in assistant: explicitly state KB status so it cannot hallucinate
  if (agent.isBuiltIn) {
    if (ragChunks.length === 0 && memories.length === 0) {
      parts.push(
        `## ⚠️ Knowledge Base Status: EMPTY\n` +
        `No documents have been uploaded and no memories have been saved for this client yet.\n` +
        `You MUST NOT invent or assume any facts about this client's specific business.\n` +
        `When asked about client-specific details, respond: "The knowledge base is empty — I don't have verified information about this yet. Please upload documents or add memories to get started."`
      )
    } else if (ragChunks.length === 0) {
      parts.push(
        `## ⚠️ Knowledge Base Status: NO MATCHING DOCUMENTS\n` +
        `No knowledge base documents matched this query. Only the memories above are available.\n` +
        `Do not invent facts — only use what is in the memories and client profile.`
      )
    }
  }

  return parts.join('\n\n')
}
