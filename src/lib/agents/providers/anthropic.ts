import Anthropic from '@anthropic-ai/sdk'
import type { LLMProvider, ChatParams, ChatResult, StreamChunk } from './index'

type SystemBlock = { type: 'text'; text: string; cache_control?: { type: 'ephemeral' } }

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
    const response = await this.client.messages.create({
      model: params.model,
      max_tokens: params.maxTokens,
      temperature: params.temperature,
      system: this.buildSystem(params.system, params.enablePromptCaching) as Parameters<typeof this.client.messages.create>[0]['system'],
      messages: params.messages,
    })

    const content = response.content
      .filter((b) => b.type === 'text')
      .map((b) => (b as { type: 'text'; text: string }).text)
      .join('')

    const usage = response.usage as {
      input_tokens: number
      output_tokens: number
      cache_read_input_tokens?: number
    }

    return {
      content,
      inputTokens: usage.input_tokens,
      outputTokens: usage.output_tokens,
      cachedTokens: usage.cache_read_input_tokens ?? 0,
      modelUsed: response.model,
    }
  }

  async *stream(params: ChatParams): AsyncGenerator<StreamChunk> {
    try {
      const stream = this.client.messages.stream({
        model: params.model,
        max_tokens: params.maxTokens,
        temperature: params.temperature,
        system: this.buildSystem(params.system, params.enablePromptCaching) as Parameters<typeof this.client.messages.create>[0]['system'],
        messages: params.messages,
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

      yield {
        type: 'done',
        result: {
          content: final.content
            .filter((b) => b.type === 'text')
            .map((b) => (b as { type: 'text'; text: string }).text)
            .join(''),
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
