import type { AiProvider } from '@prisma/client'
import prisma from '@/lib/prisma'
import { decryptKey } from './crypto'

/** The default API key saved for a provider, decrypted. For the server's own calls: never a server
 *  action (a browser could ask for it), and never returned to a screen. */
export async function savedProviderKey(provider: AiProvider): Promise<string | null> {
  const key = await prisma.apiKey.findFirst({ where: { provider, isDefault: true } })
  return key ? decryptKey(key.encryptedKey) : null
}
