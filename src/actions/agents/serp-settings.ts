'use server'

import { revalidatePath } from 'next/cache'
import prisma from '@/lib/prisma'
import { requireAdminOrManager } from '@/lib/agents/auth'

const PROVIDERS = ['DATAFORSEO', 'MCP_SCRAPER'] as const

export async function getSerpProviderSetting(): Promise<string> {
  await requireAdminOrManager()
  const s = await prisma.systemSettings.upsert({
    where: { id: 'singleton' },
    update: {},
    create: { id: 'singleton' },
    select: { defaultSerpProvider: true },
  })
  return s.defaultSerpProvider
}

export async function setSerpProviderSetting(
  provider: string,
): Promise<{ ok: boolean; error?: string }> {
  await requireAdminOrManager()
  if (!PROVIDERS.includes(provider as (typeof PROVIDERS)[number])) {
    return { ok: false, error: `Unknown provider: ${provider}` }
  }
  await prisma.systemSettings.update({
    where: { id: 'singleton' },
    data: { defaultSerpProvider: provider },
  })
  revalidatePath('/agents/settings')
  return { ok: true }
}
