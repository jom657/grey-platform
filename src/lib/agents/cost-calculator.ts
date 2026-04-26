// Pricing in USD per 1M tokens (input / output / cache-read / cache-write)
const PRICING: Record<string, { input: number; output: number; cacheRead: number; cacheWrite: number }> = {
  'claude-haiku-4-5-20251001': { input: 1.00, output: 5.00, cacheRead: 0.10, cacheWrite: 1.25 },
  'claude-haiku-4-5':          { input: 1.00, output: 5.00, cacheRead: 0.10, cacheWrite: 1.25 },
  'claude-sonnet-4-5':         { input: 3.00, output: 15.00, cacheRead: 0.30, cacheWrite: 3.75 },
  'claude-sonnet-4-6':         { input: 3.00, output: 15.00, cacheRead: 0.30, cacheWrite: 3.75 },
  'claude-opus-4-7':           { input: 15.00, output: 75.00, cacheRead: 1.50, cacheWrite: 18.75 },
  'gpt-4o':                    { input: 2.50, output: 10.00, cacheRead: 1.25, cacheWrite: 2.50 },
  'gpt-4o-mini':               { input: 0.15, output: 0.60,  cacheRead: 0.075, cacheWrite: 0.15 },
  'gpt-4.1':                   { input: 2.00, output: 8.00,  cacheRead: 0.50, cacheWrite: 2.00 },
  'gpt-4.1-mini':              { input: 0.40, output: 1.60,  cacheRead: 0.10, cacheWrite: 0.40 },
}

const DEFAULT_PRICING = { input: 3.00, output: 15.00, cacheRead: 0.30, cacheWrite: 3.75 }

export function calculateCostCents(params: {
  model: string
  inputTokens: number
  outputTokens: number
  cachedTokens?: number
}): number {
  const pricing = PRICING[params.model] ?? DEFAULT_PRICING
  const cached = params.cachedTokens ?? 0
  const regularInput = Math.max(0, params.inputTokens - cached)

  const costUsd =
    (regularInput / 1_000_000) * pricing.input +
    (cached / 1_000_000) * pricing.cacheRead +
    (params.outputTokens / 1_000_000) * pricing.output

  return Math.round(costUsd * 100)
}

export function formatCostCents(cents: number): string {
  if (cents < 1) return '<$0.01'
  return `$${(cents / 100).toFixed(2)}`
}
