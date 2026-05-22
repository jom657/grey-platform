import type { ImageProviderClient, ImageGenRequest, ImageGenResult } from '../types'

// Google Gemini "Nano Banana" image generation via the REST API.
// Endpoint: https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent
// Docs: https://ai.google.dev/gemini-api/docs/image-generation
//
// Gemini returns image bytes inline as base64 in the response candidates'
// inlineData. We pull the first image part and ignore any text the model
// emits alongside (it sometimes narrates what it generated).
//
// Note: we use direct fetch instead of @google/generative-ai SDK because
// the SDK changes its public API across versions and pinning is fragile.
// One JSON POST is much easier to keep stable.

interface GeminiInlineData {
  mimeType: string
  data: string // base64
}

interface GeminiPart {
  text?: string
  inlineData?: GeminiInlineData
  inline_data?: GeminiInlineData // snake_case variant seen in some responses
}

interface GeminiCandidate {
  content?: { parts?: GeminiPart[] }
}

interface GeminiResponse {
  candidates?: GeminiCandidate[]
  promptFeedback?: { blockReason?: string }
  error?: { message?: string; code?: number; status?: string }
}

export const googleImageClient: ImageProviderClient = {
  async generate(
    req: ImageGenRequest,
    modelId: string,
    apiKey: string,
  ): Promise<ImageGenResult> {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      modelId,
    )}:generateContent?key=${encodeURIComponent(apiKey)}`

    const parts: Array<Record<string, unknown>> = [{ text: req.prompt }]
    if (req.referenceImageBase64 && req.referenceImageMimeType) {
      parts.push({
        inline_data: {
          mime_type: req.referenceImageMimeType,
          data: req.referenceImageBase64,
        },
      })
    }

    const body = {
      contents: [{ role: 'user', parts }],
      // generationConfig.responseModalities tells Gemini we want image
      // output (some image-capable models default to text-only otherwise).
      generationConfig: {
        responseModalities: ['Image', 'Text'],
      },
    }

    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })

    const json = (await res.json().catch(() => ({}))) as GeminiResponse

    if (!res.ok) {
      const msg =
        json.error?.message ??
        `Gemini image gen failed (HTTP ${res.status})`
      throw new Error(msg)
    }
    if (json.promptFeedback?.blockReason) {
      throw new Error(
        `Prompt blocked by Gemini safety filter: ${json.promptFeedback.blockReason}`,
      )
    }

    const parts2 = json.candidates?.[0]?.content?.parts ?? []
    const imagePart = parts2.find((p) => p.inlineData ?? p.inline_data)
    const data = imagePart?.inlineData ?? imagePart?.inline_data
    if (!data?.data) {
      const textPart = parts2.find((p) => typeof p.text === 'string')?.text
      throw new Error(
        textPart
          ? `Gemini returned text instead of an image: ${textPart.slice(0, 200)}`
          : 'Gemini returned no image data',
      )
    }

    return {
      bytes: Buffer.from(data.data, 'base64'),
      mimeType: data.mimeType ?? 'image/png',
      modelUsed: modelId,
    }
  },
}
