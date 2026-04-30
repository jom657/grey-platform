import { OpenAIProvider } from './openai'

// OpenRouter is OpenAI-compatible; just uses a different baseURL.
export class OpenRouterProvider extends OpenAIProvider {
  constructor(apiKey: string) {
    super(apiKey, 'https://openrouter.ai/api/v1')
  }
}
