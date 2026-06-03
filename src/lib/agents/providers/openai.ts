import OpenAI from 'openai'
import type { LLMProvider, ChatParams, ChatResult, StreamChunk, ChatMessage } from './index'
import type { ToolDefinition, ProposedToolCall } from '../tools/types'

type OAIMessage = OpenAI.Chat.Completions.ChatCompletionMessageParam

function toOpenAIMessages(system: string, messages: ChatMessage[]): OAIMessage[] {
  const out: OAIMessage[] = [{ role: 'system', content: system }]
  for (const m of messages) {
    if (m.role === 'tool') {
      out.push({
        role: 'tool',
        tool_call_id: m.toolCallId ?? '',
        content: m.content,
      })
    } else if (m.role === 'assistant' && m.toolCalls && m.toolCalls.length > 0) {
      out.push({
        role: 'assistant',
        content: m.content || null,
        tool_calls: m.toolCalls.map((tc) => ({
          id: tc.id,
          type: 'function',
          function: { name: tc.name, arguments: JSON.stringify(tc.args ?? {}) },
        })),
      })
    } else {
      out.push({ role: m.role, content: m.content } as OAIMessage)
    }
  }
  return out
}

function toOpenAITools(tools: ToolDefinition[]): OpenAI.Chat.Completions.ChatCompletionTool[] {
  return tools.map((t) => ({
    type: 'function',
    function: {
      name: t.name,
      description: t.description,
      parameters: t.parameters as unknown as Record<string, unknown>,
    },
  }))
}

export class OpenAIProvider implements LLMProvider {
  private client: OpenAI

  constructor(apiKey: string, baseURL?: string) {
    this.client = new OpenAI({ apiKey, baseURL })
  }

  async chat(params: ChatParams): Promise<ChatResult> {
    const response = await this.client.chat.completions.create(
      {
        model: params.model,
        max_tokens: params.maxTokens,
        temperature: params.temperature,
        messages: toOpenAIMessages(params.system, params.messages),
        ...(params.tools && params.tools.length > 0 ? { tools: toOpenAITools(params.tools) } : {}),
      },
      params.signal ? { signal: params.signal } : undefined,
    )

    const choice = response.choices[0]
    const content = choice?.message?.content ?? ''
    const usage = response.usage

    const toolCalls: ProposedToolCall[] = []
    const tcs = choice?.message?.tool_calls
    if (tcs) {
      for (const tc of tcs) {
        if (tc.type === 'function') {
          let args: Record<string, unknown> = {}
          try { args = JSON.parse(tc.function.arguments || '{}') } catch { /* keep empty */ }
          toolCalls.push({ id: tc.id, name: tc.function.name, args })
        }
      }
    }

    const stopReason: ChatResult['stopReason'] =
      choice?.finish_reason === 'tool_calls' ? 'tool_use'
      : choice?.finish_reason === 'stop' ? 'end_turn'
      : choice?.finish_reason === 'length' ? 'max_tokens'
      : 'other'

    return {
      content,
      toolCalls: toolCalls.length > 0 ? toolCalls : undefined,
      stopReason,
      inputTokens: usage?.prompt_tokens ?? 0,
      outputTokens: usage?.completion_tokens ?? 0,
      cachedTokens: (usage as { prompt_tokens_details?: { cached_tokens?: number } })
        ?.prompt_tokens_details?.cached_tokens ?? 0,
      modelUsed: response.model,
    }
  }

  async *stream(params: ChatParams): AsyncGenerator<StreamChunk> {
    try {
      const stream = await this.client.chat.completions.create({
        model: params.model,
        max_tokens: params.maxTokens,
        temperature: params.temperature,
        messages: toOpenAIMessages(params.system, params.messages),
        ...(params.tools && params.tools.length > 0 ? { tools: toOpenAITools(params.tools) } : {}),
        stream: true,
        stream_options: { include_usage: true },
      })

      let fullContent = ''
      let inputTokens = 0
      let outputTokens = 0
      let cachedTokens = 0
      let modelUsed = params.model
      let finishReason: string | null = null
      // Tool calls assemble incrementally over deltas
      const toolCallAcc: Map<number, { id: string; name: string; argsJson: string }> = new Map()

      for await (const chunk of stream) {
        const choice = chunk.choices[0]
        const delta = choice?.delta?.content
        if (delta) {
          fullContent += delta
          yield { type: 'delta', delta }
        }
        if (choice?.delta?.tool_calls) {
          for (const tc of choice.delta.tool_calls) {
            const idx = tc.index ?? 0
            const existing = toolCallAcc.get(idx) ?? { id: '', name: '', argsJson: '' }
            if (tc.id) existing.id = tc.id
            if (tc.function?.name) existing.name = tc.function.name
            if (tc.function?.arguments) existing.argsJson += tc.function.arguments
            toolCallAcc.set(idx, existing)
          }
        }
        if (choice?.finish_reason) finishReason = choice.finish_reason
        if (chunk.usage) {
          inputTokens = chunk.usage.prompt_tokens ?? 0
          outputTokens = chunk.usage.completion_tokens ?? 0
          cachedTokens = (chunk.usage as { prompt_tokens_details?: { cached_tokens?: number } })
            ?.prompt_tokens_details?.cached_tokens ?? 0
        }
        if (chunk.model) modelUsed = chunk.model
      }

      const toolCalls: ProposedToolCall[] = []
      for (const v of toolCallAcc.values()) {
        if (!v.name) continue
        let args: Record<string, unknown> = {}
        try { args = JSON.parse(v.argsJson || '{}') } catch { /* ignore */ }
        toolCalls.push({ id: v.id, name: v.name, args })
      }

      const stopReason: ChatResult['stopReason'] =
        finishReason === 'tool_calls' ? 'tool_use'
        : finishReason === 'stop' ? 'end_turn'
        : finishReason === 'length' ? 'max_tokens'
        : 'other'

      yield {
        type: 'done',
        result: {
          content: fullContent,
          toolCalls: toolCalls.length > 0 ? toolCalls : undefined,
          stopReason,
          inputTokens,
          outputTokens,
          cachedTokens,
          modelUsed,
        },
      }
    } catch (err) {
      yield { type: 'error', error: err instanceof Error ? err.message : String(err) }
    }
  }
}
