'use server'

import { revalidatePath } from 'next/cache'
import prisma from '@/lib/prisma'
import { requireAdminOrManager } from '@/lib/agents/auth'
import { docIngestionQueue } from '@/lib/agents/queue'
import { embedText, isEmbeddingAvailable } from '@/lib/agents/embeddings'
import type { KnowledgeDocumentWithChunkCount } from '@/types/agents'

export async function getDocuments(clientId: string): Promise<KnowledgeDocumentWithChunkCount[]> {
  await requireAdminOrManager()
  return prisma.knowledgeDocument.findMany({
    where: { clientId },
    include: { _count: { select: { chunks: true } } },
    orderBy: { createdAt: 'desc' },
  })
}

export async function createDocument(data: {
  clientId: string
  sourceType: 'PDF' | 'DOCX' | 'XLSX' | 'TXT' | 'URL' | 'PASTED' | 'VIDEO' | 'AUDIO'
  sourceRef: string
  title: string
  originalFilePath?: string
  mimeType?: string
  sizeBytes?: number
}) {
  const { userId } = await requireAdminOrManager()

  const doc = await prisma.knowledgeDocument.create({
    data: {
      clientId: data.clientId,
      sourceType: data.sourceType,
      sourceRef: data.sourceRef,
      title: data.title,
      originalFilePath: data.originalFilePath ?? null,
      mimeType: data.mimeType ?? null,
      sizeBytes: data.sizeBytes ?? null,
      status: 'QUEUED',
      createdById: userId,
    },
  })

  // Queue ingestion job — falls back to direct processing if Redis unavailable
  try {
    await docIngestionQueue.add('ingest', { documentId: doc.id }, { jobId: doc.id })
  } catch {
    // Redis not available (local dev without docker-compose) — process synchronously
    const { ingestDocument } = await import('@/lib/agents/ingestion/pipeline')
    ingestDocument(doc.id).catch((err: Error) =>
      console.error('[knowledge] sync ingestion failed:', err.message)
    )
  }

  revalidatePath(`/agents/clients/${data.clientId}/knowledge`)
  return { doc }
}

export async function deleteDocument(id: string) {
  await requireAdminOrManager()
  const doc = await prisma.knowledgeDocument.findUniqueOrThrow({ where: { id } })
  await prisma.knowledgeDocument.delete({ where: { id } })
  revalidatePath(`/agents/clients/${doc.clientId}/knowledge`)
  return { success: true }
}

export async function retryDocument(id: string) {
  await requireAdminOrManager()
  await prisma.knowledgeDocument.update({
    where: { id },
    data: { status: 'QUEUED', error: null },
  })
  try {
    await docIngestionQueue.add('ingest', { documentId: id }, { jobId: `${id}-retry-${Date.now()}` })
  } catch {
    const { ingestDocument } = await import('@/lib/agents/ingestion/pipeline')
    ingestDocument(id).catch((err: Error) =>
      console.error('[knowledge] sync retry failed:', err.message)
    )
  }
  return { success: true }
}

export interface SearchResult {
  chunkId: string
  documentId: string
  documentTitle: string
  content: string
  similarity: number
  tokenCount: number
}

export async function searchKnowledge(
  clientId: string,
  query: string,
  k = 5
): Promise<SearchResult[]> {
  await requireAdminOrManager()

  if (!isEmbeddingAvailable()) {
    // Fall back to basic text search
    const chunks = await prisma.knowledgeChunk.findMany({
      where: {
        clientId,
        content: { contains: query, mode: 'insensitive' },
      },
      include: { document: { select: { title: true } } },
      take: k,
    })
    return chunks.map((c) => ({
      chunkId: c.id,
      documentId: c.documentId,
      documentTitle: c.document.title,
      content: c.content,
      similarity: 1,
      tokenCount: c.tokenCount,
    }))
  }

  const queryEmbedding = await embedText(query)
  const vec = JSON.stringify(queryEmbedding)

  const rows = await prisma.$queryRaw<
    { id: string; documentId: string; documentTitle: string; content: string; tokenCount: number; similarity: number }[]
  >`
    SELECT kc.id, kc."documentId", kd.title AS "documentTitle", kc.content, kc."tokenCount",
           1 - (kc.embedding <=> ${vec}::vector) AS similarity
    FROM "KnowledgeChunk" kc
    JOIN "KnowledgeDocument" kd ON kd.id = kc."documentId"
    WHERE kc."clientId" = ${clientId} AND kc.embedding IS NOT NULL
    ORDER BY kc.embedding <=> ${vec}::vector
    LIMIT ${k}
  `

  return rows.map((r) => ({
    chunkId: r.id,
    documentId: r.documentId,
    documentTitle: r.documentTitle,
    content: r.content,
    similarity: Number(r.similarity),
    tokenCount: Number(r.tokenCount),
  }))
}
