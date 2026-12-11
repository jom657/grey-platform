import type { ImageProviderClient, ImageGenRequest, ImageGenResult } from '../types'
import { aspectToDimensions, ImageProviderError } from '../types'

// OpenAI image generation via /v1/images/generations.
// Supported models: gpt-image-1 (newest, best), dall-e-3 (legacy).
// Docs: https://platform.openai.com/docs/api-reference/images/create
//
// gpt-image-1 returns base64 by default (response_format is implicit).
// dall-e-3 supports response_format=b64_json explicitly.

interface OpenAIImageResponse {
  created?: number
  data?: Array<{ b64_json?: string; url?: string; revised_prompt?: string }>
  error?: { message?: string; type?: string; code?: string }
}

function sizeForModel(modelId: string, aspect: ImageGenRequest['aspectRatio']): string {
  // gpt-image-1 accepts "1024x1024" | "1024x1536" | "1536x1024" | "auto"
  // dall-e-3 accepts "1024x1024" | "1024x1792" | "1792x1024"
  const { width, height } = aspectToDimensions(aspect)
  if (modelId.startsWith('dall-e-3')) {
    if (width > height) return '1792x1024'
    if (height > width) return '1024x1792'
    return '1024x1024'
  }
  // gpt-image-1 — snap to its three supported sizes
  if (width > height) return '1536x1024'
  if (height > width) return '1024x1536'
  return '1024x1024'
}

export const openaiImageClient: ImageProviderClient = {
  async generate(
    req: ImageGenRequest,
    modelId: string,
    apiKey: string,
  ): Promise<ImageGenResult> {
    const body: Record<string, unknown> = {
      model: modelId,
      prompt: req.prompt,
      n: 1,
      size: sizeForModel(modelId, req.aspectRatio),
    }
    // dall-e-3 requires explicit response_format; gpt-image-1 returns b64
    // by default and rejects this param.
    if (modelId.startsWith('dall-e-3')) {
      body.response_format = 'b64_json'
    }

    const res = await fetch('https://api.openai.com/v1/images/generations', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(body),
    })

    const json = (await res.json().catch(() => ({}))) as OpenAIImageResponse

    if (!res.ok) {
      const msg = json.error?.message ?? `OpenAI image gen failed (HTTP ${res.status})`
      throw new ImageProviderError(msg, res.status, json.error?.code ?? json.error?.type ?? null)
    }

    const first = json.data?.[0]
    if (!first?.b64_json) {
      throw new Error('OpenAI returned no image data')
    }

    return {
      bytes: Buffer.from(first.b64_json, 'base64'),
      mimeType: 'image/png',
      modelUsed: modelId,
      revisedPrompt: first.revised_prompt,
    }
  },
}
