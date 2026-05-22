'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import prisma from '@/lib/prisma'
import { requireAdmin } from '@/lib/agents/auth'
import { encryptKey, decryptKey, maskKey } from '@/lib/agents/security/crypto'
import type { AiProvider } from '@/types/agents'
import type { ApiKeyWithMasked } from '@/types/agents'

const createKeySchema = z.object({
  provider: z.enum(['ANTHROPIC', 'OPENAI', 'OPENROUTER', 'GOOGLE']),
  keyName: z.string().min(1).max(100),
  key: z.string().min(10),
  isDefault: z.boolean().default(false),
})

export async function getApiKeys(): Promise<ApiKeyWithMasked[]> {
  await requireAdmin()
  const keys = await prisma.apiKey.findMany({
    orderBy: [{ provider: 'asc' }, { createdAt: 'asc' }],
  })
  return keys.map((k) => ({
    ...k,
    encryptedKey: '',
    maskedKey: maskKey(decryptKey(k.encryptedKey)),
  }))
}

export async function createApiKey(data: z.infer<typeof createKeySchema>) {
  const { userId } = await requireAdmin()
  const { key, ...rest } = createKeySchema.parse(data)

  if (rest.isDefault) {
    await prisma.apiKey.updateMany({
      where: { provider: rest.provider as AiProvider },
      data: { isDefault: false },
    })
  }

  const record = await prisma.apiKey.create({
    data: {
      ...rest,
      provider: rest.provider as AiProvider,
      encryptedKey: encryptKey(key),
      createdById: userId,
    },
  })

  revalidatePath('/agents/settings/api-keys')
  return { id: record.id }
}

export async function deleteApiKey(id: string) {
  await requireAdmin()
  await prisma.apiKey.delete({ where: { id } })
  revalidatePath('/agents/settings/api-keys')
  return { success: true }
}

export async function setDefaultApiKey(id: string) {
  await requireAdmin()
  const key = await prisma.apiKey.findUniqueOrThrow({ where: { id } })
  await prisma.apiKey.updateMany({
    where: { provider: key.provider },
    data: { isDefault: false },
  })
  await prisma.apiKey.update({ where: { id }, data: { isDefault: true } })
  revalidatePath('/agents/settings/api-keys')
  return { success: true }
}

export async function getDecryptedApiKey(provider: AiProvider): Promise<string | null> {
  const key = await prisma.apiKey.findFirst({ where: { provider, isDefault: true } })
  if (!key) return null
  return decryptKey(key.encryptedKey)
}
