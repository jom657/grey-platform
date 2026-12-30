import type { ToolDefinition, ProposedToolCall } from '../tools/types'

export interface ChatMessage {
  role: 'user' | 'assistant' | 'tool'
  content: string
  // For role='assistant' messages that contain tool calls
  toolCalls?: ProposedToolCall[]
  // For role='tool' messages — id of the tool_call this is responding to
  toolCallId?: string
  toolName?: string
}

export interface ChatParams {
  model: string
  system: string
  messages: ChatMessage[]
  maxTokens: number
  temperature: number
  enablePromptCaching: boolean
  tools?: ToolDefinition[]
  // Optional abort signal for per-request timeouts. Both Anthropic and OpenAI
  // SDKs accept `signal` in request options — without it, an upstream hiccup
  // hangs the call until the SDK's default 10-minute timeout fires.
  signal?: AbortSignal
}

export interface ChatResult {
  content: string
  toolCalls?: ProposedToolCall[]
  stopReason?: 'end_turn' | 'tool_use' | 'max_tokens' | 'other'
  inputTokens: number
  outputTokens: number
  cachedTokens: number
  modelUsed: string
}

export interface StreamChunk {
  type: 'delta' | 'done' | 'error'
  delta?: string
  result?: ChatResult
  error?: string
}

export interface LLMProvider {
  chat(params: ChatParams): Promise<ChatResult>
  stream(params: ChatParams): AsyncGenerator<StreamChunk>
}

export async function getProvider(
  provider: 'ANTHROPIC' | 'OPENAI' | 'OPENROUTER',
  apiKey?: string
): Promise<LLMProvider> {
  if (!apiKey) {
    try {
      const { savedProviderKey } = await import('@/lib/agents/security/provider-key')
      apiKey = (await savedProviderKey(provider)) ?? undefined
    } catch {
      // Not in a server action context — use env only
    }
    if (!apiKey) {
      if (provider === 'ANTHROPIC') apiKey = process.env.ANTHROPIC_API_KEY
      else if (provider === 'OPENAI') apiKey = process.env.OPENAI_API_KEY
      else if (provider === 'OPENROUTER') apiKey = process.env.OPENROUTER_API_KEY
    }
  }

  if (!apiKey) throw new Error(`No API key configured for provider: ${provider}`)

  if (provider === 'ANTHROPIC') {
    const { AnthropicProvider } = await import('./anthropic')
    return new AnthropicProvider(apiKey)
  }

  if (provider === 'OPENAI') {
    const { OpenAIProvider } = await import('./openai')
    return new OpenAIProvider(apiKey)
  }

  if (provider === 'OPENROUTER') {
    const { OpenRouterProvider } = await import('./openrouter')
    return new OpenRouterProvider(apiKey)
  }

  throw new Error(`Unknown provider: ${provider}`)
}
