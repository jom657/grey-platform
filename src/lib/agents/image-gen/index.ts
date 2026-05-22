import prisma from '@/lib/prisma'
import { decryptKey } from '@/lib/agents/security/crypto'
import type { AiProvider } from '@prisma/client'
import { googleImageClient } from './providers/google'
import { openaiImageClient } from './providers/openai'
import type { ImageGenRequest, ImageGenResult, ImageProviderClient } from './types'

export type { ImageGenRequest, ImageGenResult } from './types'

const CLIENTS: Partial<Record<AiProvider, ImageProviderClient>> = {
  GOOGLE: googleImageClient,
  OPENAI: openaiImageClient,
}

interface ResolvedImageModel {
  provider: AiProvider
  model: string
}

// Resolves which image provider/model to use for a given agent. Falls back
// to system defaults when the agent has no override. Mirrors the LLM
// resolution pattern in src/lib/agents/system-defaults.ts.
export async function resolveImageModelForAgent(
  agentId: string,
): Promise<ResolvedImageModel | null> {
  const agent = await prisma.agent.findUnique({
    where: { id: agentId },
    select: {
      enableImageGen: true,
      enableToolUse: true,
      imageProviderOverride: true,
      imageModelOverride: true,
    },
  })
  if (!agent || !agent.enableImageGen || !agent.enableToolUse) return null
  if (agent.imageProviderOverride && agent.imageModelOverride) {
    return {
      provider: agent.imageProviderOverride,
      model: agent.imageModelOverride,
    }
  }
  const settings = await prisma.systemSettings.upsert({
    where: { id: 'singleton' },
    update: {},
    create: { id: 'singleton' },
    select: { defaultImageProvider: true, defaultImageModel: true },
  })
  return {
    provider: settings.defaultImageProvider,
    model: settings.defaultImageModel,
  }
}

// Looks up the API key for an image provider — prefers the default key
// flagged for that provider in the ApiKey table, falls back to env vars
// for providers that traditionally use them.
async function getKeyForProvider(provider: AiProvider): Promise<string | null> {
  const row = await prisma.apiKey.findFirst({
    where: { provider, isDefault: true },
  })
  if (row) {
    try {
      return decryptKey(row.encryptedKey)
    } catch {
      return null
    }
  }
  // Env fallbacks so a fresh install with .env-managed keys still works.
  if (provider === 'GOOGLE') return process.env.GOOGLE_GEMINI_API_KEY ?? null
  if (provider === 'OPENAI') return process.env.OPENAI_API_KEY ?? null
  return null
}

export async function generateImage(opts: {
  provider: AiProvider
  model: string
  request: ImageGenRequest
}): Promise<ImageGenResult> {
  const client = CLIENTS[opts.provider]
  if (!client) {
    throw new Error(
      `Provider ${opts.provider} does not support image generation. Use GOOGLE or OPENAI.`,
    )
  }
  const apiKey = await getKeyForProvider(opts.provider)
  if (!apiKey) {
    throw new Error(
      `No API key configured for provider ${opts.provider}. Add one in /agents/settings.`,
    )
  }
  return client.generate(opts.request, opts.model, apiKey)
}

// Estimate cents per image — coarse, used to bill conversations roughly so
// the UI can show a counter. Update as provider pricing shifts.
export function estimateImageCostCents(provider: AiProvider, model: string): number {
  if (provider === 'GOOGLE') return 4 // gemini-2.5-flash-image ~ $0.04
  if (provider === 'OPENAI') {
    if (model.startsWith('dall-e-3')) return 4
    // gpt-image-1 quality default ~ $0.04, high ~ $0.17. Use a midpoint.
    return 8
  }
  return 5
}
