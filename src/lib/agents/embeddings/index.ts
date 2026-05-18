// We hit Voyage's REST API directly instead of using the `voyageai` SDK because
// the SDK ships a broken ESM build (directory imports without explicit
// extensions) that Node refuses to load under strict ESM resolution.
const VOYAGE_MODEL = 'voyage-3'
const VOYAGE_ENDPOINT = 'https://api.voyageai.com/v1/embeddings'
const OPENAI_MODEL = 'text-embedding-3-small'
const DIMENSIONS = 1024
const BATCH_SIZE = 128

function getProvider(): 'voyage' | 'openai' | null {
  // Explicit override wins. Lets you pin OpenAI even when VOYAGE_API_KEY is
  // still in the env (handy for temporary swaps). Set EMBEDDING_PROVIDER=openai
  // or EMBEDDING_PROVIDER=voyage in .env.
  const forced = process.env.EMBEDDING_PROVIDER?.toLowerCase()
  if (forced === 'openai') return process.env.OPENAI_API_KEY ? 'openai' : null
  if (forced === 'voyage') return process.env.VOYAGE_API_KEY ? 'voyage' : null

  // Default preference: Voyage first, OpenAI fallback.
  if (process.env.VOYAGE_API_KEY) return 'voyage'
  if (process.env.OPENAI_API_KEY) return 'openai'
  return null
}

interface VoyageEmbeddingResponse {
  data?: Array<{ embedding: number[]; index: number }>
  detail?: string
  error?: { message?: string }
}

async function voyageEmbed(batch: string[]): Promise<number[][]> {
  const res = await fetch(VOYAGE_ENDPOINT, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${process.env.VOYAGE_API_KEY}`,
    },
    body: JSON.stringify({ input: batch, model: VOYAGE_MODEL }),
  })
  if (!res.ok) {
    const text = await res.text()
    throw new Error(`Voyage embeddings failed (${res.status}): ${text.slice(0, 500)}`)
  }
  const json = (await res.json()) as VoyageEmbeddingResponse
  if (!json.data) {
    throw new Error(
      `Voyage embeddings returned no data: ${json.detail ?? json.error?.message ?? 'unknown'}`,
    )
  }
  // Voyage returns items in the order they were sent (and includes index).
  // Sort by index defensively in case that ever changes.
  return json.data
    .slice()
    .sort((a, b) => a.index - b.index)
    .map((item) => item.embedding)
}

export async function embedBatch(texts: string[]): Promise<number[][]> {
  const provider = getProvider()
  if (!provider) {
    throw new Error('No embedding provider configured. Set VOYAGE_API_KEY or OPENAI_API_KEY.')
  }

  const results: number[][] = []
  for (let i = 0; i < texts.length; i += BATCH_SIZE) {
    const batch = texts.slice(i, i + BATCH_SIZE)
    if (provider === 'voyage') {
      const embeddings = await voyageEmbed(batch)
      for (const embedding of embeddings) results.push(embedding)
    } else {
      const { default: OpenAI } = await import('openai')
      const client = new OpenAI({ apiKey: process.env.OPENAI_API_KEY })
      const res = await client.embeddings.create({
        model: OPENAI_MODEL,
        input: batch,
        dimensions: DIMENSIONS,
      })
      for (const item of res.data) {
        results.push(item.embedding)
      }
    }
  }
  return results
}

export async function embedText(text: string): Promise<number[]> {
  const [embedding] = await embedBatch([text])
  return embedding
}

export function cosineSimilarity(a: number[], b: number[]): number {
  let dot = 0, normA = 0, normB = 0
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i]
    normA += a[i] * a[i]
    normB += b[i] * b[i]
  }
  if (normA === 0 || normB === 0) return 0
  return dot / (Math.sqrt(normA) * Math.sqrt(normB))
}

export function isEmbeddingAvailable(): boolean {
  return getProvider() !== null
}
