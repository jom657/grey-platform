export interface ChatMessage {
  role: 'user' | 'assistant'
  content: string
}

export interface ChatParams {
  model: string
  system: string
  messages: ChatMessage[]
  maxTokens: number
  temperature: number
  enablePromptCaching: boolean
}

export interface ChatResult {
  content: string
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
    // Try DB-stored key first, then env fallback
    try {
      const { getDecryptedApiKey } = await import('@/actions/agents/api-keys')
      apiKey = (await getDecryptedApiKey(provider)) ?? undefined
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
