'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'
import prisma from '@/lib/prisma'
import { requireAdminOrManager } from '@/lib/agents/auth'
import { invalidateSystemDefaultLLMCache } from '@/lib/agents/system-defaults'

export async function getSystemDefaultLLMForAdmin() {
  await requireAdminOrManager()
  const settings = await prisma.systemSettings.upsert({
    where: { id: 'singleton' },
    update: {},
    create: { id: 'singleton' },
    select: { defaultLlmProvider: true, defaultLlmModel: true },
  })
  return {
    provider: settings.defaultLlmProvider,
    model: settings.defaultLlmModel,
  }
}

const updateSchema = z.object({
  provider: z.enum(['ANTHROPIC', 'OPENAI', 'OPENROUTER']),
  model: z.string().min(1).max(200),
})

export async function updateSystemDefaultLLM(input: z.infer<typeof updateSchema>) {
  await requireAdminOrManager()
  const parsed = updateSchema.parse(input)
  await prisma.systemSettings.upsert({
    where: { id: 'singleton' },
    update: { defaultLlmProvider: parsed.provider, defaultLlmModel: parsed.model },
    create: {
      id: 'singleton',
      defaultLlmProvider: parsed.provider,
      defaultLlmModel: parsed.model,
    },
  })
  invalidateSystemDefaultLLMCache()
  revalidatePath('/agents/settings/models')
  return { success: true }
}

// ─── System default IMAGE model + Drive parent folder ──────────────────────
// Parallel of the LLM default knob above, but for the generate_image tool.
// Admin-editable on /agents/settings (image-generation section).

export async function getSystemImageDefaultsForAdmin() {
  await requireAdminOrManager()
  const settings = await prisma.systemSettings.upsert({
    where: { id: 'singleton' },
    update: {},
    create: { id: 'singleton' },
    select: {
      defaultImageProvider: true,
      defaultImageModel: true,
      aiImagesDriveParentFolderId: true,
    },
  })
  return {
    provider: settings.defaultImageProvider,
    model: settings.defaultImageModel,
    driveParentFolderId: settings.aiImagesDriveParentFolderId,
  }
}

const updateImageSchema = z.object({
  provider: z.enum(['GOOGLE', 'OPENAI']),
  model: z.string().min(1).max(200),
  driveParentFolderId: z
    .string()
    .max(200)
    .nullable()
    .optional()
    .transform((v) => (v && v.trim().length > 0 ? v.trim() : null)),
})

export async function updateSystemImageDefaults(
  input: z.infer<typeof updateImageSchema>,
) {
  await requireAdminOrManager()
  const parsed = updateImageSchema.parse(input)
  await prisma.systemSettings.upsert({
    where: { id: 'singleton' },
    update: {
      defaultImageProvider: parsed.provider,
      defaultImageModel: parsed.model,
      aiImagesDriveParentFolderId: parsed.driveParentFolderId,
    },
    create: {
      id: 'singleton',
      defaultImageProvider: parsed.provider,
      defaultImageModel: parsed.model,
      aiImagesDriveParentFolderId: parsed.driveParentFolderId,
    },
  })
  revalidatePath('/agents/settings')
  return { success: true }
}
