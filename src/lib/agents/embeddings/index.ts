// Dynamic imports avoid Turbopack statically bundling voyageai's broken ESM build
const VOYAGE_MODEL = 'voyage-3'
const OPENAI_MODEL = 'text-embedding-3-small'
const DIMENSIONS = 1024
const BATCH_SIZE = 128

function getProvider(): 'voyage' | 'openai' | null {
  if (process.env.VOYAGE_API_KEY) return 'voyage'
  if (process.env.OPENAI_API_KEY) return 'openai'
  return null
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
      const { VoyageAIClient } = await import('voyageai')
      const client = new VoyageAIClient({ apiKey: process.env.VOYAGE_API_KEY! })
      const res = await client.embed({ input: batch, model: VOYAGE_MODEL })
      for (const item of res.data ?? []) {
        results.push(item.embedding as number[])
      }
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
