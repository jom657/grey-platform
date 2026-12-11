import { randomBytes } from 'node:crypto'
import prisma from '@/lib/prisma'
import { toAgentFileName } from '@/lib/agency-agents/mcp/tool-kit'

const FALLBACK_MODEL = 'gpt-image-1'

/** The image provider and model for agent images: always OpenAI; the saved default model when it is an OpenAI one. */
export async function resolveAgentImageModel(): Promise<{ provider: 'OPENAI'; model: string }> {
  const s = await prisma.systemSettings.upsert({
    where: { id: 'singleton' },
    create: { id: 'singleton' },
    update: {},
    select: { defaultImageProvider: true, defaultImageModel: true },
  })
  return { provider: 'OPENAI', model: s.defaultImageProvider === 'OPENAI' && s.defaultImageModel ? s.defaultImageModel : FALLBACK_MODEL }
}

/**
 * A C1 file name for a generated image. The default is `image-<YYYYMMDD>-<4 hex>.<ext>`; a requested
 * name is cleaned (a trailing image extension is replaced by `ext`). A name already in `taken` gets
 * `-2`, `-3` before the extension.
 */
export function nextImageName(
  taken: string[],
  requested: string | undefined,
  ext: 'png' | 'jpg' | 'webp',
  now: Date,
): string {
  const day = now.toISOString().slice(0, 10).replace(/-/g, '')
  const fallback = `image-${day}-${randomBytes(2).toString('hex')}`
  const cleaned = requested ? toAgentFileName(requested.replace(/\.(png|jpe?g|webp)$/i, ''), fallback) : fallback
  const base = cleaned.replace(/\.+$/, '').slice(0, 85) || fallback
  const used = new Set(taken)
  let name = `${base}.${ext}`
  for (let n = 2; used.has(name); n++) name = `${base}-${n}.${ext}`
  return name
}
