import { z } from 'zod'
import sharp from 'sharp'
import { tenantDb } from '@/lib/tenant/db'
import { generateImage } from '@/lib/agents/image-gen'
import { ImageProviderError } from '@/lib/agents/image-gen/types'
import { CLIENT_SCOPE_REFUSAL, assertClientInScope, type RunContext } from '@/lib/agency-agents/run-context'
import { IMAGE_CAP_REACHED, releaseAgentImage, reserveAgentImage } from '@/lib/agency-agents/usage'
import { nextImageName, resolveAgentImageModel } from '@/lib/agency-agents/images'
import { runSees } from '@/lib/agency-agents/visibility'
import { err, fileResult, type AgentFile as ToolFile, type AgentToolServer } from './tool-kit'

export const IMAGE_REFUSED = "The image couldn't be made from that prompt. Try different wording."
export const IMAGE_UNAVAILABLE = "Image generation isn't available right now."

const EXT: Record<string, 'png' | 'jpg' | 'webp'> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' }

export function registerAgentImageTools(server: AgentToolServer, ctx: RunContext): void {
  const { token } = ctx
  const agencyId = token.agencyId

  server.tool(
    'generate_image',
    "Makes one image from a text prompt for a client and returns it as a file. Counts against the agency's monthly image limit. To use the image, name it in propose_action or propose_deliverable; the runner saves it to ./in/<name>.",
    {
      clientAccountId: z.string().min(1).max(64),
      prompt: z.string().min(1).max(4000),
      aspectRatio: z.enum(['1:1', '16:9', '9:16', '4:3', '3:4']).optional(),
      name: z.string().max(100).optional(),
    },
    async ({ clientAccountId, prompt, aspectRatio, name }) => {
      const scope = await assertClientInScope(ctx, clientAccountId)
      if ('error' in scope) return err(CLIENT_SCOPE_REFUSAL)
      // A failed image is given back on the month it was counted in, also when the month ends meanwhile.
      const reservedAt = new Date()
      if (!(await reserveAgentImage(agencyId, token.access, reservedAt))) return err(IMAGE_CAP_REACHED)

      let made: Awaited<ReturnType<typeof generateImage>>
      let ext: 'png' | 'jpg' | 'webp'
      let width: number
      let height: number
      try {
        const { provider, model } = await resolveAgentImageModel()
        made = await generateImage({ provider, model, request: { prompt, aspectRatio } })
        const e = EXT[made.mimeType]
        if (!e) throw new Error(`unsupported image type ${made.mimeType}`)
        ext = e
        const meta = await sharp(made.bytes).metadata()
        width = meta.width ?? 0
        height = meta.height ?? 0
      } catch (e) {
        await releaseAgentImage(agencyId, token.access, reservedAt).catch((re) => console.error('[agent-mcp] image release failed:', re))
        // Provider text goes to the server log only.
        console.error('[agent-mcp] generate_image failed:', e instanceof Error ? e.message : e)
        return err(e instanceof ImageProviderError && e.isRefusal ? IMAGE_REFUSED : IMAGE_UNAVAILABLE)
      }

      const db = tenantDb(agencyId)
      // The chat's running reply owns the file; an `agent:try` chat has none, and the file is still returned.
      const message = await db.agentChatMessage.findFirst({
        where: { chatId: token.chatId, chat: runSees(token.access), role: 'ASSISTANT', status: 'RUNNING' },
        select: { id: true },
      })
      const taken = message
        ? (await db.agentFile.findMany({ where: { chatId: token.chatId, chat: runSees(token.access), messageId: message.id }, select: { name: true } })).map((f) => f.name)
        : []
      const fileName = nextImageName(taken, name, ext, new Date())
      if (message) {
        await db.agentFile.create({
          data: {
            chatId: token.chatId,
            messageId: message.id,
            name: fileName,
            size: made.bytes.length,
            mimeType: made.mimeType,
            data: new Uint8Array(made.bytes),
          },
        })
      }
      const file: ToolFile = { name: fileName, mimeType: made.mimeType, bytes: made.bytes }
      return fileResult(
        `Image saved as ${fileName} (${width}x${height}). Name it in propose_action or propose_deliverable; the runner saves it to ./in/${fileName}.`,
        [file],
      )
    },
  )
}
