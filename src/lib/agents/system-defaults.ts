import prisma from '@/lib/prisma'
import type { AiProvider } from '@prisma/client'

const CACHE_TTL_MS = 60_000

let cached: { provider: AiProvider; model: string; ts: number } | null = null

/**
 * Returns the system-wide default LLM (provider + model). This is the
 * deepest fallback used by skill execution when a skill has no
 * providerOverride/modelOverride and no SkillRun-attached agent. Read from
 * the `SystemSettings` singleton row so admins can edit at runtime via
 * /agents/settings/models. Cached in-process for 60s.
 */
export async function getSystemDefaultLLM(): Promise<{
  provider: AiProvider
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
  cached = {
    provider: settings.defaultLlmProvider,
    model: settings.defaultLlmModel,
    ts: now,
  }
  return { provider: cached.provider, model: cached.model }
}

export function invalidateSystemDefaultLLMCache() {
  cached = null
}
