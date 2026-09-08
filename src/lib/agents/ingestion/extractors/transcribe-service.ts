import { readFile } from 'fs/promises'
import path from 'path'

export function isTranscribeServiceConfigured(): boolean {
  return !!process.env.TRANSCRIBE_SERVICE_URL && !!process.env.TRANSCRIBE_SERVICE_TOKEN
}

// POST the file to the self-hosted faster-whisper service. Throws on any failure
// so the caller (transcribeFile) can fall back to OpenAI.
export async function transcribeViaService(filePath: string): Promise<string> {
  const url = process.env.TRANSCRIBE_SERVICE_URL
  const token = process.env.TRANSCRIBE_SERVICE_TOKEN
  if (!url || !token) throw new Error('Transcription service is not configured')

  const buffer = await readFile(filePath)
  const form = new FormData()
  form.append('file', new Blob([buffer]), path.basename(filePath))

  const res = await fetch(`${url.replace(/\/$/, '')}/transcribe`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: form,
  })
  if (!res.ok) {
    const body = await res.text().catch(() => '')
    throw new Error(`Transcription service ${res.status}: ${body.slice(0, 200)}`)
  }
  const json = (await res.json()) as { text?: string }
  if (typeof json.text !== 'string') throw new Error('Transcription service returned no text')
  return json.text
}
