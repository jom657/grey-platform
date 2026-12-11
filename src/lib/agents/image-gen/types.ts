import type { AiProvider } from '@prisma/client'

export interface ImageGenRequest {
  prompt: string
  aspectRatio?: '1:1' | '16:9' | '9:16' | '4:3' | '3:4'
  // Optional reference image as base64 — passed to providers that support
  // multimodal input (Gemini does, gpt-image-1 doesn't today).
  referenceImageBase64?: string
  referenceImageMimeType?: string
}

export interface ImageGenResult {
  // Raw image bytes the dispatcher returns to the caller. Dispatcher does
  // not handle storage — that's the Drive helper's job.
  bytes: Buffer
  mimeType: string
  // The actual model id used (echoed back so the caller can log cost).
  modelUsed: string
  // Optional provider-side cost estimate in cents (some providers expose it).
  costCents?: number
  // Provider-supplied revised prompt if the provider rewrote it (OpenAI
  // does this for safety/moderation reasons). Useful to surface in chat.
  revisedPrompt?: string
}

export interface ImageProviderClient {
  generate(req: ImageGenRequest, modelId: string, apiKey: string): Promise<ImageGenResult>
}

export type ImageGenProvider = Extract<AiProvider, 'GOOGLE' | 'OPENAI'>

// Aspect ratio → pixel dimensions for providers that take width/height
// instead of an "aspect" string. Square 1024 is the safe default.
export function aspectToDimensions(aspect: ImageGenRequest['aspectRatio']): {
  width: number
  height: number
} {
  switch (aspect) {
    case '16:9':
      return { width: 1536, height: 864 }
    case '9:16':
      return { width: 864, height: 1536 }
    case '4:3':
      return { width: 1280, height: 960 }
    case '3:4':
      return { width: 960, height: 1280 }
    case '1:1':
    default:
      return { width: 1024, height: 1024 }
  }
}

/** A provider's HTTP failure, with the status and error code. `message` is provider text: server log only. */
export class ImageProviderError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string | null,
  ) {
    super(message)
    this.name = 'ImageProviderError'
  }

  /** True when the provider turned the prompt down (a 400 with a moderation, safety or content-policy code). */
  get isRefusal(): boolean {
    return this.status === 400 && /moderation|safety|content_policy/i.test(this.code ?? '')
  }
}
