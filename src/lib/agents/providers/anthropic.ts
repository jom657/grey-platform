import Anthropic from '@anthropic-ai/sdk'
import type { LLMProvider, ChatParams, ChatResult, StreamChunk, ChatMessage } from './index'
import type { ToolDefinition, ProposedToolCall } from '../tools/types'

type SystemBlock = { type: 'text'; text: string; cache_control?: { type: 'ephemeral' } }

interface AnthropicMessage {
  role: 'user' | 'assistant'
  content: string | Array<
    | { type: 'text'; text: string }
    | { type: 'tool_use'; id: string; name: string; input: unknown }
    | { type: 'tool_result'; tool_use_id: string; content: string }
  >
}

function toAnthropicMessages(messages: ChatMessage[]): AnthropicMessage[] {
  // Group consecutive tool messages into a single user message with tool_result blocks
  const out: AnthropicMessage[] = []
  for (const m of messages) {
    if (m.role === 'tool') {
      const last = out[out.length - 1]
      const block = { type: 'tool_result' as const, tool_use_id: m.toolCallId ?? '', content: m.content }
      if (last && last.role === 'user' && Array.isArray(last.content)) {
        last.content.push(block)
      } else {
        out.push({ role: 'user', content: [block] })
      }
    } else if (m.role === 'assistant' && m.toolCalls && m.toolCalls.length > 0) {
      const blocks: AnthropicMessage['content'] = []
      if (m.content) blocks.push({ type: 'text', text: m.content })
      for (const tc of m.toolCalls) {
        blocks.push({ type: 'tool_use', id: tc.id, name: tc.name, input: tc.args })
      }
      out.push({ role: 'assistant', content: blocks })
    } else {
      out.push({ role: m.role, content: m.content })
    }
  }
  return out
}

function toAnthropicTools(tools: ToolDefinition[]): Anthropic.Messages.Tool[] {
  return tools.map((t) => ({
    name: t.name,
    description: t.description,
    input_schema: t.parameters as unknown as Anthropic.Messages.Tool.InputSchema,
  }))
}

export class AnthropicProvider implements LLMProvider {
  private client: Anthropic

  constructor(apiKey: string) {
    this.client = new Anthropic({ apiKey })
  }

  private buildSystem(system: string, cache: boolean): string | SystemBlock[] {
    if (!cache) return system
    return [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }]
  }

  async chat(params: ChatParams): Promise<ChatResult> {
    const response = await this.client.messages.create(
      {
        model: params.model,
        max_tokens: params.maxTokens,
        temperature: params.temperature,
        system: this.buildSystem(params.system, params.enablePromptCaching) as Parameters<typeof this.client.messages.create>[0]['system'],
        messages: toAnthropicMessages(params.messages) as Parameters<typeof this.client.messages.create>[0]['messages'],
        ...(params.tools && params.tools.length > 0 ? { tools: toAnthropicTools(params.tools) } : {}),
      },
      params.signal ? { signal: params.signal } : undefined,
    )

    let content = ''
    const toolCalls: ProposedToolCall[] = []
    for (const block of response.content) {
      if (block.type === 'text') content += block.text
      else if (block.type === 'tool_use') {
        toolCalls.push({
          id: block.id,
          name: block.name,
          args: (block.input ?? {}) as Record<string, unknown>,
        })
      }
    }

    const usage = response.usage as {
      input_tokens: number
      output_tokens: number
      cache_read_input_tokens?: number
    }

    const stopReason: ChatResult['stopReason'] =
      response.stop_reason === 'tool_use' ? 'tool_use'
      : response.stop_reason === 'end_turn' ? 'end_turn'
      : response.stop_reason === 'max_tokens' ? 'max_tokens'
      : 'other'

    return {
      content,
      toolCalls: toolCalls.length > 0 ? toolCalls : undefined,
      stopReason,
      inputTokens: usage.input_tokens,
      outputTokens: usage.output_tokens,
      cachedTokens: usage.cache_read_input_tokens ?? 0,
      modelUsed: response.model,
    }
  }

  async *stream(params: ChatParams): AsyncGenerator<StreamChunk> {
    try {
      // Tool-bearing turns are handled non-streamed by the agent loop.
      // This stream() path is for plain text completion only.
      const stream = this.client.messages.stream({
        model: params.model,
        max_tokens: params.maxTokens,
        temperature: params.temperature,
        system: this.buildSystem(params.system, params.enablePromptCaching) as Parameters<typeof this.client.messages.create>[0]['system'],
        messages: toAnthropicMessages(params.messages) as Parameters<typeof this.client.messages.create>[0]['messages'],
        ...(params.tools && params.tools.length > 0 ? { tools: toAnthropicTools(params.tools) } : {}),
      })

      for await (const event of stream) {
        if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') {
          yield { type: 'delta', delta: event.delta.text }
        }
      }

      const final = await stream.finalMessage()
      const usage = final.usage as {
        input_tokens: number
        output_tokens: number
        cache_read_input_tokens?: number
      }

      let content = ''
      const toolCalls: ProposedToolCall[] = []
      for (const block of final.content) {
        if (block.type === 'text') content += block.text
        else if (block.type === 'tool_use') {
          toolCalls.push({
            id: block.id,
            name: block.name,
            args: (block.input ?? {}) as Record<string, unknown>,
          })
        }
      }

      yield {
        type: 'done',
        result: {
          content,
          toolCalls: toolCalls.length > 0 ? toolCalls : undefined,
          stopReason: final.stop_reason === 'tool_use' ? 'tool_use' : 'end_turn',
          inputTokens: usage.input_tokens,
          outputTokens: usage.output_tokens,
          cachedTokens: usage.cache_read_input_tokens ?? 0,
          modelUsed: final.model,
        },
      }
    } catch (err) {
      yield { type: 'error', error: err instanceof Error ? err.message : String(err) }
    }
  }
}
