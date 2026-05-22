import prisma from '@/lib/prisma'
import { getProvider } from './providers'
import { retrieveContext } from './retrieval/rag'
import { buildSystemPrompt } from './prompt-builder'
import { calculateCostCents } from './cost-calculator'
import { getToolsForAgent, getToolByName } from './tools/registry'
import { getAttachedSkillTools } from './tools/skill-tools'
import type { ChatMessage, ChatResult } from './providers'
import type { ProposedToolCall, ToolContext, ToolDefinition } from './tools/types'
import type { UsageOrigin } from '@prisma/client'

// Models considered "premium" for auto-escalation when handling mutating tools
const ESCALATION_MODEL = 'claude-sonnet-4-6'
const ESCALATION_PROVIDER = 'ANTHROPIC' as const

const MAX_TOOL_TURNS = 6

function enqueueMemoryJobs(conversationId: string) {
  import('@/lib/agents/queue')
    .then(({ memoryQueue }) => {
      memoryQueue.add('memory-extract', { conversationId }, { jobId: `extract-${conversationId}-${Date.now()}` }).catch(() => {})
      memoryQueue.add('conversation-summarize', { conversationId }, { jobId: `summarize-${conversationId}-${Date.now()}`, delay: 2000 }).catch(() => {})
    })
    .catch(() => {})
}

export interface AgentTurnParams {
  conversationId: string
  userMessage: string
  origin?: UsageOrigin
}

export interface AgentResumeParams {
  conversationId: string
  origin?: UsageOrigin
}

export type AgentStreamEvent =
  | { type: 'delta'; delta: string }
  | { type: 'tool_call_running'; id: string; name: string; args: Record<string, unknown> }
  | { type: 'tool_call_result'; id: string; name: string; ok: boolean; summary: string; sources?: { title: string; url?: string }[] }
  | { type: 'tool_call_proposed'; id: string; name: string; args: Record<string, unknown> }
  | { type: 'model_escalated'; from: string; to: string; reason: string }
  | { type: 'done'; result: { content: string; inputTokens: number; outputTokens: number; cachedTokens: number; costCents: number; modelUsed: string } }
  | { type: 'paused_for_approval'; toolCallIds: string[] }
  | { type: 'error'; error: string }

interface ConvCtx {
  conversation: Awaited<ReturnType<typeof loadConversationContext>>
  systemPrompt: string
  history: ChatMessage[]
  toolCtx: ToolContext
  userId: string
  // Per-agent runtime tools generated from attached skills. Resolved via
  // `findToolDef` below so calls fall back from this list to the static
  // registry. Empty when the agent has no skills attached or tool-use is
  // disabled.
  agentSkillTools: ToolDefinition[]
}

// Resolve a tool by name across both the global static registry and the
// agent's attached-skill tools. Used everywhere the agent loop needs to
// look up a tool the model has called.
function findToolDef(name: string, dynamic: ToolDefinition[]): ToolDefinition | undefined {
  return getToolByName(name) ?? dynamic.find((t) => t.name === name)
}

async function loadConversationContext(conversationId: string) {
  return prisma.agentConversation.findUniqueOrThrow({
    where: { id: conversationId },
    include: {
      agent: true,
      client: true,
      messages: {
        orderBy: { createdAt: 'asc' },
        take: 60,
      },
    },
  })
}

function dbMessagesToHistory(messages: Array<{ role: string; content: string; toolCalls: unknown; createdAt: Date; id: string }>): ChatMessage[] {
  // Convert DB messages to provider ChatMessage[], preserving tool_use / tool_result structure
  const out: ChatMessage[] = []
  for (const m of messages) {
    if (m.role === 'USER') {
      out.push({ role: 'user', content: m.content })
    } else if (m.role === 'ASSISTANT') {
      const toolCalls = (m.toolCalls as ProposedToolCall[] | null) ?? undefined
      out.push({ role: 'assistant', content: m.content, toolCalls })
    } else if (m.role === 'TOOL') {
      // toolCalls field stores { toolCallId, toolName } for tool result messages
      const meta = m.toolCalls as { toolCallId?: string; toolName?: string } | null
      out.push({
        role: 'tool',
        content: m.content,
        toolCallId: meta?.toolCallId,
        toolName: meta?.toolName,
      })
    }
  }
  return out
}

async function prepareContext(conversationId: string, origin: UsageOrigin, includeUserMessage?: string): Promise<ConvCtx> {
  const conversation = await loadConversationContext(conversationId)
  const { agent, client } = conversation

  const queryForRag = includeUserMessage ?? conversation.messages.filter((m) => m.role === 'USER').slice(-1)[0]?.content ?? ''
  const [ragChunks, memories, voiceLibrary, agentSkillTools] = await Promise.all([
    agent.enableRag && queryForRag
      ? retrieveContext(client.id, queryForRag).catch((err: unknown) => {
          // Don't fail the whole chat if KB retrieval errors — log and continue
          // without injected context. The user-facing tool call surfaces its
          // own errors when the agent invokes searchKnowledgeBase explicitly.
          console.error('[agent-loop] RAG retrieval failed:', err instanceof Error ? err.message : err)
          return []
        })
      : Promise.resolve([]),
    agent.enableMemory
      ? prisma.agentMemory.findMany({ where: { clientId: client.id, active: true }, orderBy: { createdAt: 'desc' }, take: 20 })
      : Promise.resolve([]),
    // getVoiceExamples is registered for every agent (see tools/registry.ts),
    // so any agent with tool use can call it. Prefetch the per-type counts so
    // the prompt hint surfaces. Cheap groupBy query — single index hit.
    agent.enableToolUse
      ? prisma.contentOutput
          .groupBy({
            by: ['contentType'],
            where: { clientId: client.id },
            _count: { _all: true },
            orderBy: { _count: { contentType: 'desc' } },
          })
          .then((rows) => rows.map((r) => ({ contentType: r.contentType, count: r._count._all })))
      : Promise.resolve([]),
    // Per-agent skill tools — only meaningful when the agent can use tools
    // at all. Each attached skill becomes a callable `skill__<name>` tool.
    agent.enableToolUse ? getAttachedSkillTools(agent.id) : Promise.resolve([]),
  ])

  const systemPrompt = buildSystemPrompt({ agent, client, ragChunks, memories, voiceLibrary })
  const history = dbMessagesToHistory(conversation.messages)
  if (includeUserMessage) history.push({ role: 'user', content: includeUserMessage })

  // For tool execution context, use the conversation's startedById as the userId
  const userId = conversation.startedById ?? ''
  const toolCtx: ToolContext = {
    conversationId,
    clientId: client.id,
    agentId: agent.id,
    userId,
    origin,
  }

  return { conversation, systemPrompt, history, toolCtx, userId, agentSkillTools }
}

interface RunResult {
  finalContent: string
  inputTokens: number
  outputTokens: number
  cachedTokens: number
  costCents: number
  modelUsed: string
  pausedToolCallIds?: string[]
}

async function* runToolLoop(ctx: ConvCtx): AsyncGenerator<AgentStreamEvent, RunResult> {
  const { conversation, systemPrompt, history, toolCtx, agentSkillTools } = ctx
  const { agent } = conversation
  const tools = [
    ...getToolsForAgent({
      isBuiltIn: agent.isBuiltIn,
      enableRag: agent.enableRag,
      enableMemory: agent.enableMemory,
      enableToolUse: agent.enableToolUse,
      enableImageGen: agent.enableImageGen,
    }),
    ...agentSkillTools,
  ]

  const currentProvider = agent.provider as 'ANTHROPIC' | 'OPENAI' | 'OPENROUTER'
  const currentModel = agent.model
  let totalInput = 0
  let totalOutput = 0
  let totalCached = 0
  let totalCost = 0
  let lastModelUsed = currentModel

  for (let turn = 0; turn < MAX_TOOL_TURNS; turn++) {
    const provider = await getProvider(currentProvider)
    let result: ChatResult
    try {
      result = await provider.chat({
        model: currentModel,
        system: systemPrompt,
        messages: history,
        maxTokens: agent.maxTokens,
        temperature: agent.temperature,
        enablePromptCaching: currentProvider === 'ANTHROPIC',
        tools,
      })
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      yield { type: 'error', error: msg }
      throw err
    }

    const turnCost = calculateCostCents({
      model: result.modelUsed,
      inputTokens: result.inputTokens,
      outputTokens: result.outputTokens,
      cachedTokens: result.cachedTokens,
    })
    totalInput += result.inputTokens
    totalOutput += result.outputTokens
    totalCached += result.cachedTokens
    totalCost += turnCost
    lastModelUsed = result.modelUsed

    // No tool calls — final answer. Persist and emit deltas.
    if (!result.toolCalls || result.toolCalls.length === 0) {
      await prisma.agentMessage.create({
        data: {
          conversationId: toolCtx.conversationId,
          role: 'ASSISTANT',
          content: result.content,
          inputTokens: result.inputTokens,
          outputTokens: result.outputTokens,
          cachedTokens: result.cachedTokens,
          costCents: turnCost,
          modelUsed: result.modelUsed,
          origin: toolCtx.origin,
        },
      })
      yield { type: 'delta', delta: result.content }
      return {
        finalContent: result.content,
        inputTokens: totalInput,
        outputTokens: totalOutput,
        cachedTokens: totalCached,
        costCents: totalCost,
        modelUsed: lastModelUsed,
      }
    }

    // Tool calls present — split into auto-execute vs confirm-required
    const callsByDef = result.toolCalls.map((tc) => ({ tc, def: findToolDef(tc.name, agentSkillTools) }))
    const validCalls = callsByDef.filter((c) => c.def !== undefined)
    const requiresConfirm = validCalls.some((c) => c.def!.requiresConfirm)

    // Persist the assistant message that proposed these tools
    const proposedMsg = await prisma.agentMessage.create({
      data: {
        conversationId: toolCtx.conversationId,
        role: 'ASSISTANT',
        content: result.content,
        toolCalls: result.toolCalls as unknown as object,
        inputTokens: result.inputTokens,
        outputTokens: result.outputTokens,
        cachedTokens: result.cachedTokens,
        costCents: turnCost,
        modelUsed: result.modelUsed,
        origin: toolCtx.origin,
      },
    })

    // Append assistant turn to in-memory history
    history.push({ role: 'assistant', content: result.content, toolCalls: result.toolCalls })

    if (requiresConfirm) {
      // Pause: emit each proposed call (with whether it needs approval), exit loop
      const proposedIds: string[] = []
      for (const { tc, def } of validCalls) {
        if (def!.requiresConfirm) {
          yield { type: 'tool_call_proposed', id: tc.id, name: tc.name, args: tc.args }
          proposedIds.push(tc.id)
        } else {
          // Auto-execute even when paired with confirm-required calls? For simplicity, treat the whole turn as paused.
          yield { type: 'tool_call_proposed', id: tc.id, name: tc.name, args: tc.args }
          proposedIds.push(tc.id)
        }
      }
      yield { type: 'paused_for_approval', toolCallIds: proposedIds }
      return {
        finalContent: result.content,
        inputTokens: totalInput,
        outputTokens: totalOutput,
        cachedTokens: totalCached,
        costCents: totalCost,
        modelUsed: lastModelUsed,
        pausedToolCallIds: proposedIds,
      }
    }

    // Auto-execute all (read-only) tools
    for (const { tc, def } of validCalls) {
      if (!def) continue
      yield { type: 'tool_call_running', id: tc.id, name: tc.name, args: tc.args }
      let toolResultContent: string
      let summary: string
      let sources: { title: string; url?: string }[] | undefined
      let ok = true
      try {
        const res = await def.handler(tc.args, toolCtx)
        toolResultContent = res.summary
        summary = res.summary
        sources = res.sources
      } catch (err) {
        ok = false
        const errMsg = err instanceof Error ? err.message : String(err)
        toolResultContent = `Tool error: ${errMsg}`
        summary = errMsg
      }

      // Persist tool result message
      await prisma.agentMessage.create({
        data: {
          conversationId: toolCtx.conversationId,
          role: 'TOOL',
          content: toolResultContent,
          toolCalls: { toolCallId: tc.id, toolName: tc.name } as unknown as object,
          origin: toolCtx.origin,
        },
      })
      history.push({ role: 'tool', content: toolResultContent, toolCallId: tc.id, toolName: tc.name })

      yield { type: 'tool_call_result', id: tc.id, name: tc.name, ok, summary, sources }
    }

    // Loop continues — model will see tool results and either call more tools or produce final answer

    // Suppress unused-variable warnings (proposedMsg is intentionally unused beyond persistence)
    void proposedMsg
    void currentProvider
    void ESCALATION_MODEL
    void ESCALATION_PROVIDER
  }

  // Hit max turns without resolution
  const fallback = 'I made several tool calls but did not reach a final answer. Please try rephrasing your question.'
  await prisma.agentMessage.create({
    data: {
      conversationId: toolCtx.conversationId,
      role: 'ASSISTANT',
      content: fallback,
      origin: toolCtx.origin,
    },
  })
  yield { type: 'delta', delta: fallback }
  return {
    finalContent: fallback,
    inputTokens: totalInput,
    outputTokens: totalOutput,
    cachedTokens: totalCached,
    costCents: totalCost,
    modelUsed: lastModelUsed,
  }
}

export async function* streamAgentTurn(params: AgentTurnParams): AsyncGenerator<AgentStreamEvent> {
  const { conversationId, userMessage } = params
  const origin: UsageOrigin = params.origin ?? 'AGENTS_TAB'
  // Persist the user message first so subsequent loads see it
  await prisma.agentMessage.create({
    data: { conversationId, role: 'USER', content: userMessage, origin },
  })

  // Auto-title from first user message
  const conv = await prisma.agentConversation.findUnique({
    where: { id: conversationId },
    select: { title: true, _count: { select: { messages: true } } },
  })
  if (conv && !conv.title && conv._count.messages === 1) {
    const title = userMessage.replace(/\s+/g, ' ').trim().slice(0, 80)
    await prisma.agentConversation.update({ where: { id: conversationId }, data: { title } })
  }

  const ctx = await prepareContext(conversationId, origin)

  let final: RunResult | undefined
  try {
    const gen = runToolLoop(ctx)
    while (true) {
      const next = await gen.next()
      if (next.done) {
        final = next.value
        break
      }
      yield next.value
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    yield { type: 'error', error: msg }
    return
  }

  await prisma.agentConversation.update({
    where: { id: conversationId },
    data: { updatedAt: new Date() },
  })
  // PM-tab conversations don't write training data back: members chatting from
  // a project should not accumulate memories on the client. Reads still work.
  if (origin !== 'PROJECT_TAB') {
    enqueueMemoryJobs(conversationId)
  }

  if (final && !final.pausedToolCallIds) {
    yield {
      type: 'done',
      result: {
        content: final.finalContent,
        inputTokens: final.inputTokens,
        outputTokens: final.outputTokens,
        cachedTokens: final.cachedTokens,
        costCents: final.costCents,
        modelUsed: final.modelUsed,
      },
    }
  }
}

// Resume a paused conversation after the user has approved/rejected pending tool calls.
// `decisions` maps toolCallId → { approve: boolean }. Rejected calls produce a synthetic tool_result
// telling the model the user declined.
export async function* resumeAgentTurn(params: {
  conversationId: string
  decisions: Record<string, { approve: boolean }>
  origin?: UsageOrigin
}): AsyncGenerator<AgentStreamEvent> {
  const { conversationId, decisions } = params
  const origin: UsageOrigin = params.origin ?? 'AGENTS_TAB'

  const conversation = await loadConversationContext(conversationId)
  const lastAssistant = [...conversation.messages].reverse().find((m) => m.role === 'ASSISTANT')
  if (!lastAssistant || !lastAssistant.toolCalls) {
    yield { type: 'error', error: 'No pending tool calls to resume.' }
    return
  }
  const pending = lastAssistant.toolCalls as unknown as ProposedToolCall[]

  // Resolve dynamic skill tools so resumed approvals can target them too.
  const agentSkillTools = conversation.agent.enableToolUse
    ? await getAttachedSkillTools(conversation.agentId)
    : []

  const toolCtx: ToolContext = {
    conversationId,
    clientId: conversation.clientId,
    agentId: conversation.agentId,
    userId: conversation.startedById ?? '',
    origin,
  }

  // Execute (or reject) each pending tool call
  for (const tc of pending) {
    const decision = decisions[tc.id]
    const def = findToolDef(tc.name, agentSkillTools)
    if (!def) {
      const msg = `Unknown tool: ${tc.name}`
      await prisma.agentMessage.create({
        data: {
          conversationId,
          role: 'TOOL',
          content: msg,
          toolCalls: { toolCallId: tc.id, toolName: tc.name } as unknown as object,
          origin,
        },
      })
      yield { type: 'tool_call_result', id: tc.id, name: tc.name, ok: false, summary: msg }
      continue
    }

    if (decision && !decision.approve) {
      const msg = `User declined to run "${tc.name}".`
      await prisma.agentMessage.create({
        data: {
          conversationId,
          role: 'TOOL',
          content: msg,
          toolCalls: { toolCallId: tc.id, toolName: tc.name } as unknown as object,
          origin,
        },
      })
      yield { type: 'tool_call_result', id: tc.id, name: tc.name, ok: false, summary: msg }
      continue
    }

    // Execute
    yield { type: 'tool_call_running', id: tc.id, name: tc.name, args: tc.args }
    try {
      const res = await def.handler(tc.args, toolCtx)
      await prisma.agentMessage.create({
        data: {
          conversationId,
          role: 'TOOL',
          content: res.summary,
          toolCalls: { toolCallId: tc.id, toolName: tc.name } as unknown as object,
          origin,
        },
      })
      yield { type: 'tool_call_result', id: tc.id, name: tc.name, ok: true, summary: res.summary, sources: res.sources }
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err)
      await prisma.agentMessage.create({
        data: {
          conversationId,
          role: 'TOOL',
          content: `Tool error: ${errMsg}`,
          toolCalls: { toolCallId: tc.id, toolName: tc.name } as unknown as object,
          origin,
        },
      })
      yield { type: 'tool_call_result', id: tc.id, name: tc.name, ok: false, summary: errMsg }
    }
  }

  // Continue the loop with the new tool results in context
  const ctx = await prepareContext(conversationId, origin)
  let final: RunResult | undefined
  try {
    const gen = runToolLoop(ctx)
    while (true) {
      const next = await gen.next()
      if (next.done) {
        final = next.value
        break
      }
      yield next.value
    }
  } catch (err) {
    yield { type: 'error', error: err instanceof Error ? err.message : String(err) }
    return
  }

  await prisma.agentConversation.update({ where: { id: conversationId }, data: { updatedAt: new Date() } })
  // PM-tab conversations don't write training data back: members chatting from
  // a project should not accumulate memories on the client. Reads still work.
  if (origin !== 'PROJECT_TAB') {
    enqueueMemoryJobs(conversationId)
  }

  if (final && !final.pausedToolCallIds) {
    yield {
      type: 'done',
      result: {
        content: final.finalContent,
        inputTokens: final.inputTokens,
        outputTokens: final.outputTokens,
        cachedTokens: final.cachedTokens,
        costCents: final.costCents,
        modelUsed: final.modelUsed,
      },
    }
  }
}

// Legacy non-streaming entrypoint preserved for compatibility (e.g., scripts). Uses the same loop.
export async function runAgentTurn(params: AgentTurnParams): Promise<{ assistantMessage: string; inputTokens: number; outputTokens: number; cachedTokens: number; costCents: number; modelUsed: string }> {
  let final: RunResult | undefined
  for await (const ev of streamAgentTurn(params)) {
    if (ev.type === 'done') {
      final = {
        finalContent: ev.result.content,
        inputTokens: ev.result.inputTokens,
        outputTokens: ev.result.outputTokens,
        cachedTokens: ev.result.cachedTokens,
        costCents: ev.result.costCents,
        modelUsed: ev.result.modelUsed,
      }
    }
  }
  if (!final) throw new Error('Agent turn produced no final answer')
  return {
    assistantMessage: final.finalContent,
    inputTokens: final.inputTokens,
    outputTokens: final.outputTokens,
    cachedTokens: final.cachedTokens,
    costCents: final.costCents,
    modelUsed: final.modelUsed,
  }
}
