export const MODELS_BY_PROVIDER: Record<string, { value: string; label: string }[]> = {
  ANTHROPIC: [
    { value: 'claude-sonnet-4-6', label: 'Claude Sonnet 4.6 (Recommended)' },
    { value: 'claude-haiku-4-5-20251001', label: 'Claude Haiku 4.5 (Fast & cheap)' },
    { value: 'claude-opus-4-7', label: 'Claude Opus 4.7 (Most capable)' },
  ],
  OPENAI: [
    { value: 'gpt-4.1', label: 'GPT-4.1 (Recommended)' },
    { value: 'gpt-4.1-mini', label: 'GPT-4.1 Mini (Fast & cheap)' },
    { value: 'gpt-4o', label: 'GPT-4o' },
    { value: 'gpt-4o-mini', label: 'GPT-4o Mini' },
    { value: 'o3-mini', label: 'o3-mini (Reasoning)' },
  ],
  OPENROUTER: [
    { value: 'moonshotai/kimi-k2.6', label: 'Kimi K2.6 (Default — Best agent + cheap)' },
    { value: 'moonshotai/kimi-k2', label: 'Kimi K2 (Previous gen)' },
    { value: 'anthropic/claude-sonnet-4', label: 'Claude Sonnet 4 (via OpenRouter)' },
    { value: 'anthropic/claude-haiku-4', label: 'Claude Haiku 4 (via OpenRouter)' },
    { value: 'openai/gpt-4o', label: 'GPT-4o (via OpenRouter)' },
    { value: 'openai/gpt-4.1', label: 'GPT-4.1 (via OpenRouter)' },
    { value: 'google/gemini-2.5-pro', label: 'Gemini 2.5 Pro (via OpenRouter)' },
    { value: 'google/gemini-2.0-flash', label: 'Gemini 2.0 Flash (via OpenRouter)' },
    { value: 'meta-llama/llama-4-maverick', label: 'Llama 4 Maverick (via OpenRouter)' },
  ],
}

export const PROVIDERS = [
  { value: 'ANTHROPIC', label: 'Anthropic' },
  { value: 'OPENAI', label: 'OpenAI' },
  { value: 'OPENROUTER', label: 'OpenRouter' },
] as const
