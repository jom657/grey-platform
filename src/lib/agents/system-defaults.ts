import prisma from '@/lib/prisma'

const CACHE_TTL_MS = 60_000

// Narrowed type at the LLM boundary. The DB `AiProvider` enum also
// contains GOOGLE (used by image-gen) — that value should never reach the
// chat-completion code path, so the return type excludes it.
export type LlmProvider = 'ANTHROPIC' | 'OPENAI' | 'OPENROUTER'

let cached: { provider: LlmProvider; model: string; ts: number } | null = null

/**
 * Returns the system-wide default LLM (provider + model). This is the
 * deepest fallback used by skill execution when a skill has no
 * providerOverride/modelOverride and no SkillRun-attached agent. Read from
 * the `SystemSettings` singleton row so admins can edit at runtime via
 * /agents/settings/models. Cached in-process for 60s.
 */
export async function getSystemDefaultLLM(): Promise<{
  provider: LlmProvider
  model: string
}> {
  const now = Date.now()
  if (cached && now - cached.ts < CACHE_TTL_MS) {
    return { provider: cached.provider, model: cached.model }
  }
  const settings = await prisma.systemSettings.upsert({
    where: { id: 'singleton' },
    update: {},
    create: { id: 'singleton' },
    select: { defaultLlmProvider: true, defaultLlmModel: true },
  })
  // Defense: if an admin somehow saved GOOGLE as the LLM default, fall
  // back to ANTHROPIC so the chat path always has a valid value.
  const provider: LlmProvider =
    settings.defaultLlmProvider === 'GOOGLE'
      ? 'ANTHROPIC'
      : (settings.defaultLlmProvider as LlmProvider)
  cached = {
    provider,
    model: settings.defaultLlmModel,
    ts: now,
  }
  return { provider: cached.provider, model: cached.model }
}

export function invalidateSystemDefaultLLMCache() {
  cached = null
}
