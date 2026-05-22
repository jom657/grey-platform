import prisma from '@/lib/prisma'
import {
  generateImage,
  resolveImageModelForAgent,
  estimateImageCostCents,
} from '@/lib/agents/image-gen'
import { uploadGeneratedImageToDrive } from '@/lib/agents/image-gen/drive-storage'
import type { ToolDefinition } from './types'

// Soft cap — once a conversation has produced this many images we tell the
// model to stop. Prevents a runaway agent burning through a budget.
const IMAGES_PER_CONVERSATION_CAP = 10

async function resolveProjectIdForConversation(opts: {
  conversationId: string
  clientId: string
}): Promise<string | null> {
  const conv = await prisma.agentConversation.findUnique({
    where: { id: opts.conversationId },
    select: { projectId: true },
  })
  if (conv?.projectId) return conv.projectId

  // AGENTS_TAB conversations have no projectId — fall back to the client's
  // linked project so generated images still get organized in Drive.
  const link = await prisma.clientProjectLink.findUnique({
    where: { clientId: opts.clientId },
    select: { projectId: true },
  })
  return link?.projectId ?? null
}

async function countImagesInConversation(conversationId: string): Promise<number> {
  // Counts assistant messages whose toolCalls include a generate_image
  // call. Quick scan — conversations are short so this is cheap.
  const messages = await prisma.agentMessage.findMany({
    where: { conversationId },
    select: { toolCalls: true },
  })
  let n = 0
  for (const m of messages) {
    const calls = m.toolCalls as unknown
    if (Array.isArray(calls)) {
      for (const c of calls) {
        if (c && typeof c === 'object' && 'name' in c && (c as { name: string }).name === 'generate_image') {
          n += 1
        }
      }
    }
  }
  return n
}

function sanitizeForFilename(s: string): string {
  return s
    .replace(/[^a-zA-Z0-9\-_]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 50) || 'image'
}

export const generateImageTool: ToolDefinition = {
  name: 'generate_image',
  description:
    'Generate an image from a text prompt using the configured image model. Saves the result to the project\'s Google Drive folder and returns a markdown image URL. Use sparingly — each call has a real cost. Embed the returned markdown image URL directly in your reply so the user sees the image inline.',
  requiresConfirm: false,
  parameters: {
    type: 'object',
    properties: {
      prompt: {
        type: 'string',
        description:
          'Detailed description of the image to generate. Be specific about subject, composition, style, lighting, mood, and any text that should appear in the image. Longer, more specific prompts produce better images.',
      },
      aspectRatio: {
        type: 'string',
        enum: ['1:1', '16:9', '9:16', '4:3', '3:4'] as const,
        description:
          'Aspect ratio of the generated image. Default 1:1 (square). Use 16:9 for landscape banners, 9:16 for mobile/story formats, 4:3 for traditional photo, 3:4 for portrait.',
      },
      filename: {
        type: 'string',
        description:
          'Optional short filename (no extension) for the Drive file. Defaults to a slug of the prompt. Keep it descriptive — the team will browse these in Drive.',
      },
    },
    required: ['prompt'],
  },
  handler: async (args, ctx) => {
    const prompt = String(args.prompt ?? '').trim()
    if (!prompt) throw new Error('prompt is required')
    const aspectRatio = args.aspectRatio as
      | '1:1'
      | '16:9'
      | '9:16'
      | '4:3'
      | '3:4'
      | undefined

    // Conversation-level soft cap.
    const used = await countImagesInConversation(ctx.conversationId)
    if (used >= IMAGES_PER_CONVERSATION_CAP) {
      return {
        summary: `Image generation cap reached for this conversation (${IMAGES_PER_CONVERSATION_CAP} images already created). Tell the user they've hit the per-conversation limit and ask if they want to start a new conversation to continue.`,
        data: { capped: true, used, cap: IMAGES_PER_CONVERSATION_CAP },
      }
    }

    const resolved = await resolveImageModelForAgent(ctx.agentId)
    if (!resolved) {
      throw new Error(
        'Image generation is not enabled for this agent. Turn on "Image generation" in the agent settings.',
      )
    }

    const projectId = await resolveProjectIdForConversation({
      conversationId: ctx.conversationId,
      clientId: ctx.clientId,
    })
    if (!projectId) {
      throw new Error(
        'No project linked to this conversation. AI images need a project so they can be saved to the right Drive folder.',
      )
    }

    const result = await generateImage({
      provider: resolved.provider,
      model: resolved.model,
      request: { prompt, aspectRatio },
    })

    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
    const baseName = sanitizeForFilename(String(args.filename ?? prompt))
    const filename = `${baseName}-${stamp}.png`

    const drive = await uploadGeneratedImageToDrive({
      projectId,
      bytes: result.bytes,
      mimeType: result.mimeType,
      filename,
    })

    const costCents = estimateImageCostCents(resolved.provider, resolved.model)
    const remaining = IMAGES_PER_CONVERSATION_CAP - used - 1

    // The summary is what the LLM sees as the tool_result. We tell it
    // EXACTLY how to embed the image so it shows up inline in chat.
    const markdownImage = `![${prompt.slice(0, 80)}](${drive.directUrl})`
    return {
      summary: [
        `Generated image with ${resolved.provider} / ${resolved.model}.`,
        `Saved to Drive: ${drive.webViewLink}`,
        `Cost estimate: ~${costCents}¢. Remaining images this conversation: ${remaining}.`,
        '',
        'EMBED THIS EXACT MARKDOWN IN YOUR REPLY (the user only sees the image if you include this):',
        markdownImage,
      ].join('\n'),
      data: {
        directUrl: drive.directUrl,
        webViewLink: drive.webViewLink,
        fileId: drive.fileId,
        provider: resolved.provider,
        model: resolved.model,
        costCents,
        remaining,
        revisedPrompt: result.revisedPrompt,
      },
      sources: [{ title: filename, url: drive.webViewLink }],
    }
  },
}
