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

export interface DocumentChunkPreview {
  id: string
  chunkIndex: number
  content: string
  tokenCount: number
  hasEmbedding: boolean
}

export interface DocumentDetail {
  id: string
  title: string
  sourceType: string
  sourceRef: string
  status: string
  error: string | null
  chunkCount: number | null
  tokenCount: number | null
  chunks: DocumentChunkPreview[]
}

// Returns the doc + its extracted chunks so admins can inspect what the
// embedder actually saw. Critical for debugging cases like URL ingest that
// scraped a Google Docs sign-in wall instead of the real document.
export async function getDocumentDetail(documentId: string): Promise<DocumentDetail> {
  await requireAdminOrManager()
  const doc = await prisma.knowledgeDocument.findUniqueOrThrow({
    where: { id: documentId },
  })
  // Use raw SQL to also report whether each chunk has an embedding without
  // pulling the Unsupported("vector") column through the Prisma client.
  const chunks = await prisma.$queryRaw<
    { id: string; chunkIndex: number; content: string; tokenCount: number; hasEmbedding: boolean }[]
  >`
    SELECT id, "chunkIndex", content, "tokenCount",
           (embedding IS NOT NULL) AS "hasEmbedding"
    FROM "KnowledgeChunk"
    WHERE "documentId" = ${documentId}
    ORDER BY "chunkIndex" ASC
  `
  return {
    id: doc.id,
    title: doc.title,
    sourceType: doc.sourceType as string,
    sourceRef: doc.sourceRef,
    status: doc.status as string,
    error: doc.error,
    chunkCount: doc.chunkCount,
    tokenCount: doc.tokenCount,
    chunks: chunks.map((c) => ({
      id: c.id,
      chunkIndex: Number(c.chunkIndex),
      content: c.content,
      tokenCount: Number(c.tokenCount),
      hasEmbedding: Boolean(c.hasEmbedding),
    })),
  }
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
