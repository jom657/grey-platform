import prisma from '@/lib/prisma'
import { retrieveContext } from '@/lib/agents/retrieval/rag'
import { searchWeb } from '@/lib/agents/tools/web-search'
import {
  listAgents, listSkills, createAgent, updateAgent, attachSkill,
} from './self-management'
import {
  listLinkedProjects, listProjectSubprojects, listProjectTasks, getProjectTask,
  getProjectOverview, getProjectProgress, searchProjectFiles, listProjectFiles,
  createProjectTask, updateProjectTask, addTaskComment,
} from './project-tools'
import { draftClientUpdateTool } from './client-update-tool'
import { getVoiceExamples } from './voice-examples'
import { generateImageTool } from './image-generation'
import type { ToolDefinition } from './types'

const searchKnowledgeBase: ToolDefinition = {
  name: 'searchKnowledgeBase',
  description:
    'Search the client knowledge base (uploaded documents + chunks) for facts relevant to the user query. ALWAYS try this BEFORE webSearch. Returns the top matching excerpts with their document titles.',
  requiresConfirm: false,
  parameters: {
    type: 'object',
    properties: {
      query: { type: 'string', description: 'The natural-language search query' },
      limit: { type: 'integer', description: 'Max excerpts to return (default 5, max 10)' },
    },
    required: ['query'],
  },
  handler: async (args, ctx) => {
    const query = String(args.query ?? '')
    const limit = Math.min(Math.max(Number(args.limit ?? 5), 1), 10)
    let chunks
    try {
      chunks = await retrieveContext(ctx.clientId, query, limit)
    } catch (err: unknown) {
      // Surface the real reason instead of pretending the KB is empty —
      // common cause is the embedding provider rate-limiting or being
      // unreachable. The agent + the user both see this message in chat.
      const message = err instanceof Error ? err.message : String(err)
      console.error('[searchKnowledgeBase] retrieval failed:', message)
      return {
        summary: `Knowledge base lookup failed for "${query}": ${message}. The knowledge base itself may have content — this is a retrieval-side error (commonly the embedding provider). Tell the user the lookup errored and surface the message so they can fix it; do NOT claim the KB is empty.`,
        data: { chunks: [], error: message },
      }
    }
    if (chunks.length === 0) {
      return {
        summary: `No knowledge base results found for "${query}". Knowledge base may be empty for this query — consider proposing a webSearch.`,
        data: { chunks: [] },
      }
    }
    const lines = chunks.map((c, i) => `[${i + 1}] ${c.title} (sim ${c.similarity.toFixed(2)}): ${c.content}`)
    return {
      summary: `Found ${chunks.length} KB excerpt(s):\n${lines.join('\n\n')}`,
      data: { chunks },
      sources: chunks.map((c) => ({ title: c.title })),
    }
  },
}

const saveMemory: ToolDefinition = {
  name: 'saveMemory',
  description:
    'Persist a non-trivial, durable fact you have learned about the client (e.g. a preference, a correction, a brand rule). Use sparingly — only for facts the team will benefit from in future conversations. Requires user approval.',
  requiresConfirm: true,
  escalate: true,
  parameters: {
    type: 'object',
    properties: {
      content: { type: 'string', description: 'The fact, written as a single concise sentence.' },
      memoryType: {
        type: 'string',
        enum: ['PREFERENCE', 'CORRECTION', 'FACT', 'STYLE_RULE', 'FORBIDDEN'] as const,
        description: 'Category of memory.',
      },
      confidence: { type: 'number', description: 'Confidence 0-1 (default 0.8)' },
    },
    required: ['content', 'memoryType'],
  },
  handler: async (args, ctx) => {
    const content = String(args.content ?? '').trim()
    const memoryType = String(args.memoryType ?? 'FACT') as 'PREFERENCE' | 'CORRECTION' | 'FACT' | 'STYLE_RULE' | 'FORBIDDEN'
    const confidence = Math.min(Math.max(Number(args.confidence ?? 0.8), 0), 1)
    if (!content) throw new Error('Memory content is empty')

    const memory = await prisma.agentMemory.create({
      data: {
        clientId: ctx.clientId,
        agentId: ctx.agentId,
        memoryType,
        content,
        confidence,
        active: true,
      },
    })
    return {
      summary: `Saved memory (${memoryType}): "${content}"`,
      data: { memoryId: memory.id, memoryType, content },
    }
  },
}

const webSearch: ToolDefinition = {
  name: 'webSearch',
  description:
    'Perform a real-time web search. Use ONLY when the knowledge base does not contain the answer AND the user has approved web search. Returns titled, URL-cited results.',
  requiresConfirm: true,
  parameters: {
    type: 'object',
    properties: {
      query: { type: 'string', description: 'The search query' },
    },
    required: ['query'],
  },
  handler: async (args) => {
    const query = String(args.query ?? '').trim()
    if (!query) throw new Error('webSearch query is empty')
    const results = await searchWeb(query)
    if (results.length === 0) {
      return { summary: `No web results found for "${query}".`, data: { results: [] } }
    }
    const lines = results.map((r, i) => `[${i + 1}] ${r.title}\n  ${r.url}\n  ${r.content}`)
    return {
      summary: `Found ${results.length} web result(s):\n${lines.join('\n\n')}`,
      data: { results },
      sources: results.map((r) => ({ title: r.title, url: r.url })),
    }
  },
}

export const TOOL_REGISTRY: Record<string, ToolDefinition> = {
  // Knowledge / web / memory
  searchKnowledgeBase,
  saveMemory,
  webSearch,
  // Self-management (agents + skills)
  listAgents,
  listSkills,
  createAgent,
  updateAgent,
  attachSkill,
  // Project integration
  listLinkedProjects,
  listProjectSubprojects,
  listProjectTasks,
  getProjectTask,
  getProjectOverview,
  getProjectProgress,
  searchProjectFiles,
  listProjectFiles,
  createProjectTask,
  updateProjectTask,
  addTaskComment,
  // Client update composer (chat-triggered draft)
  draft_client_update: draftClientUpdateTool,
  // Voice library (few-shot examples for content generation)
  getVoiceExamples,
  // Image generation (saved to per-project Drive folder)
  generate_image: generateImageTool,
}

export function getToolsForAgent(opts: {
  isBuiltIn: boolean
  enableRag: boolean
  enableMemory: boolean
  enableToolUse: boolean
  enableImageGen?: boolean
}): ToolDefinition[] {
  const tools: ToolDefinition[] = []

  // Voice library — always available so any content agent can match the
  // client's tone, regardless of other capability toggles.
  tools.push(getVoiceExamples)

  // RAG / memory follow their explicit toggles independently of the
  // broader tool-use flag.
  if (opts.enableRag) tools.push(searchKnowledgeBase)
  if (opts.enableMemory) tools.push(saveMemory)

  // Everything below requires the agent to be flagged tool-using. Custom
  // agents created from the UI default to enableToolUse=true, but admins
  // can turn this off for narrowly-scoped chat-only agents.
  if (!opts.enableToolUse) return tools

  // Research
  tools.push(webSearch)

  // Project integration — read + write tools the agent uses to answer
  // questions and create/update tasks during chat.
  tools.push(
    listLinkedProjects,
    listProjectSubprojects,
    listProjectTasks,
    getProjectTask,
    getProjectOverview,
    getProjectProgress,
    searchProjectFiles,
    listProjectFiles,
    createProjectTask,
    updateProjectTask,
    addTaskComment,
  )

  // Image generation — gated on the per-agent enableImageGen flag in
  // addition to the broader enableToolUse already required above. Opt-in
  // because every call has a real provider cost.
  if (opts.enableImageGen) {
    tools.push(generateImageTool)
  }

  // Built-in (Client Assistant) only — these mutate the agents/skills
  // system itself, plus the composer trigger. Surface them only to the
  // assistant so members can't accidentally have a custom agent self-edit.
  if (opts.isBuiltIn) {
    tools.push(listAgents, listSkills, createAgent, updateAgent, attachSkill)
    tools.push(draftClientUpdateTool)
  }

  return tools
}

export function getToolByName(name: string): ToolDefinition | undefined {
  return TOOL_REGISTRY[name]
}
