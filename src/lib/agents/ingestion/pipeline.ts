import prisma from '@/lib/prisma'
import { chunkText } from './chunker'
import { embedBatch, isEmbeddingAvailable } from '@/lib/agents/embeddings'
import { extractPdf } from './extractors/pdf'
import { extractDocx } from './extractors/docx'
import { extractXlsx } from './extractors/xlsx'
import { extractUrl, extractTxt } from './extractors/url'
import { extractVideo, extractAudio } from './extractors/video'
import { createHash } from 'crypto'
import * as fs from 'fs/promises'

// Embed in sub-batches so the UI can watch chunksEmbedded climb instead of
// jumping from 0 to total in one step. The embeddings client itself batches
// at BATCH_SIZE=128, so this just controls update granularity here.
const EMBED_PROGRESS_BATCH = 32

export async function ingestDocument(documentId: string): Promise<void> {
  await prisma.knowledgeDocument.update({
    where: { id: documentId },
    data: {
      status: 'PROCESSING',
      processingStage: 'EXTRACTING',
      chunksEmbedded: null,
      error: null,
    },
  })

  try {
    const doc = await prisma.knowledgeDocument.findUniqueOrThrow({
      where: { id: documentId },
    })

    const text = await extractText(doc.sourceType as string, doc.sourceRef, doc.originalFilePath)

    if (!text || text.trim().length === 0) {
      throw new Error('Extracted text is empty')
    }

    await prisma.knowledgeDocument.update({
      where: { id: documentId },
      data: { processingStage: 'CHUNKING' },
    })
    const chunks = chunkText(text, 512, 50)

    // Embed all chunks if provider is configured
    let embeddings: number[][] | null = null
    if (isEmbeddingAvailable()) {
      await prisma.knowledgeDocument.update({
        where: { id: documentId },
        data: {
          processingStage: 'EMBEDDING',
          chunkCount: chunks.length,
          chunksEmbedded: 0,
        },
      })
      embeddings = []
      for (let i = 0; i < chunks.length; i += EMBED_PROGRESS_BATCH) {
        const slice = chunks.slice(i, i + EMBED_PROGRESS_BATCH)
        const vecs = await embedBatch(slice.map((c) => c.content))
        embeddings.push(...vecs)
        await prisma.knowledgeDocument.update({
          where: { id: documentId },
          data: { chunksEmbedded: embeddings.length },
        })
      }
    } else {
      await prisma.knowledgeDocument.update({
        where: { id: documentId },
        data: { chunkCount: chunks.length },
      })
    }

    await prisma.knowledgeDocument.update({
      where: { id: documentId },
      data: { processingStage: 'STORING' },
    })

    // Delete existing chunks (re-ingestion support)
    await prisma.knowledgeChunk.deleteMany({ where: { documentId } })

    // Insert chunks in batches of 50
    // Prisma cannot write Unsupported("vector") fields directly — use $executeRaw for embeddings
    for (let i = 0; i < chunks.length; i += 50) {
      const batch = chunks.slice(i, i + 50)

      // Create chunks without embedding first
      await prisma.$transaction(
        batch.map((chunk) =>
          prisma.knowledgeChunk.create({
            data: {
              documentId,
              clientId: doc.clientId,
              chunkIndex: chunk.index,
              content: chunk.content,
              tokenCount: chunk.tokenCount,
              contentHash: createHash('sha256').update(chunk.content).digest('hex'),
              metadata: { sourceType: doc.sourceType, title: doc.title },
            },
          })
        )
      )

      // Set embeddings via raw SQL (vector type not writable through Prisma client)
      if (embeddings) {
        for (let j = 0; j < batch.length; j++) {
          const chunk = batch[j]
          const vec = JSON.stringify(embeddings[i + j])
          await prisma.$executeRaw`
            UPDATE "KnowledgeChunk"
            SET embedding = ${vec}::vector
            WHERE "documentId" = ${documentId}
              AND "chunkIndex" = ${chunk.index}
          `
        }
      }
    }

    await prisma.knowledgeDocument.update({
      where: { id: documentId },
      data: {
        status: 'READY',
        processingStage: null,
        chunksEmbedded: null,
        tokenCount: chunks.reduce((s, c) => s + c.tokenCount, 0),
        chunkCount: chunks.length,
        processedAt: new Date(),
        error: null,
      },
    })
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    await prisma.knowledgeDocument.update({
      where: { id: documentId },
      data: {
        status: 'FAILED',
        processingStage: null,
        chunksEmbedded: null,
        error: message,
      },
    })
    throw err
  }
}

async function extractText(
  sourceType: string,
  sourceRef: string,
  filePath: string | null
): Promise<string> {
  switch (sourceType) {
    case 'URL':
      return extractUrl(sourceRef)
    case 'PASTED':
      return sourceRef
    case 'PDF':
    case 'DOCX':
    case 'XLSX':
    case 'TXT': {
      if (!filePath) throw new Error('No file path for file-based document')
      const buffer = await fs.readFile(filePath)
      if (sourceType === 'PDF') return extractPdf(buffer)
      if (sourceType === 'DOCX') return extractDocx(buffer)
      if (sourceType === 'XLSX') return await extractXlsx(buffer)
      return extractTxt(buffer)
    }
    case 'VIDEO': {
      if (!filePath) throw new Error('No file path for video document')
      return extractVideo(filePath)
    }
    case 'AUDIO': {
      if (!filePath) throw new Error('No file path for audio document')
      return extractAudio(filePath)
    }
    default:
      throw new Error(`Unsupported source type: ${sourceType}`)
  }
}
