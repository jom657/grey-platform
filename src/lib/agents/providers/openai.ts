import OpenAI from 'openai'
import type { LLMProvider, ChatParams, ChatResult, StreamChunk } from './index'

export class OpenAIProvider implements LLMProvider {
  private client: OpenAI

  constructor(apiKey: string, baseURL?: string) {
    this.client = new OpenAI({ apiKey, baseURL })
  }

  async chat(params: ChatParams): Promise<ChatResult> {
    const response = await this.client.chat.completions.create({
      model: params.model,
      max_tokens: params.maxTokens,
      temperature: params.temperature,
      messages: [
        { role: 'system', content: params.system },
        ...params.messages,
      ],
    })

    const choice = response.choices[0]
    const content = choice?.message?.content ?? ''
    const usage = response.usage

    return {
      content,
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
        messages: [
          { role: 'system', content: params.system },
          ...params.messages,
        ],
        stream: true,
        stream_options: { include_usage: true },
      })

      let fullContent = ''
      let inputTokens = 0
      let outputTokens = 0
      let cachedTokens = 0
      let modelUsed = params.model

      for await (const chunk of stream) {
        const delta = chunk.choices[0]?.delta?.content
        if (delta) {
          fullContent += delta
          yield { type: 'delta', delta }
        }
        if (chunk.usage) {
          inputTokens = chunk.usage.prompt_tokens ?? 0
          outputTokens = chunk.usage.completion_tokens ?? 0
          cachedTokens = (chunk.usage as { prompt_tokens_details?: { cached_tokens?: number } })
            ?.prompt_tokens_details?.cached_tokens ?? 0
        }
        if (chunk.model) modelUsed = chunk.model
      }

      yield {
        type: 'done',
        result: { content: fullContent, inputTokens, outputTokens, cachedTokens, modelUsed },
      }
    } catch (err) {
      yield { type: 'error', error: err instanceof Error ? err.message : String(err) }
    }
  }
}
