import prisma from '@/lib/prisma'
import { embedText, isEmbeddingAvailable } from '@/lib/agents/embeddings'

export interface RagChunk {
  content: string
  title: string
  similarity: number
}

export async function retrieveContext(
  clientId: string,
  query: string,
  k = 5,
  minSimilarity = 0.3
): Promise<RagChunk[]> {
  if (!isEmbeddingAvailable()) return []

  // Throws on failure (embedding API error, DB error). Callers decide
  // whether to log+swallow (agent-loop prep) or surface to the user (chat tool).
  const embedding = await embedText(query)
  const vec = JSON.stringify(embedding)

  const rows = await prisma.$queryRaw<
    { content: string; title: string; similarity: number }[]
  >`
    SELECT kc.content, kd.title,
           1 - (kc.embedding <=> ${vec}::vector) AS similarity
    FROM "KnowledgeChunk" kc
    JOIN "KnowledgeDocument" kd ON kd.id = kc."documentId"
    WHERE kc."clientId" = ${clientId}
      AND kc.embedding IS NOT NULL
      AND kd.status = 'READY'
    ORDER BY kc.embedding <=> ${vec}::vector
    LIMIT ${k}
  `

  return rows
    .filter((r) => Number(r.similarity) >= minSimilarity)
    .map((r) => ({
      content: r.content,
      title: r.title,
      similarity: Number(r.similarity),
    }))
}
