import { isTranscribeServiceConfigured, transcribeViaService } from './transcribe-service'
import { transcribeWithOpenAI } from './openai-transcribe'

// Transcribe a local audio file. Prefer the self-hosted service; on any service
// error fall back to OpenAI Whisper when a key is available. When the service is
// not configured at all, go straight to OpenAI.
export async function transcribeFile(filePath: string): Promise<string> {
  if (isTranscribeServiceConfigured()) {
    try {
      return await transcribeViaService(filePath)
    } catch (err) {
      if (process.env.OPENAI_API_KEY) {
        console.warn(
          '[transcribe] service failed, falling back to OpenAI Whisper:',
          err instanceof Error ? err.message : err,
        )
        return await transcribeWithOpenAI(filePath)
      }
      throw err
    }
  }
  return transcribeWithOpenAI(filePath)
}
