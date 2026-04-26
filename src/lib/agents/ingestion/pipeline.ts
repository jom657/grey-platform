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

export async function ingestDocument(documentId: string): Promise<void> {
  await prisma.knowledgeDocument.update({
    where: { id: documentId },
    data: { status: 'PROCESSING' },
  })

  try {
    const doc = await prisma.knowledgeDocument.findUniqueOrThrow({
      where: { id: documentId },
    })

    const text = await extractText(doc.sourceType as string, doc.sourceRef, doc.originalFilePath)

    if (!text || text.trim().length === 0) {
      throw new Error('Extracted text is empty')
    }

    const chunks = chunkText(text, 512, 50)

    // Embed all chunks if provider is configured
    let embeddings: number[][] | null = null
    if (isEmbeddingAvailable()) {
      embeddings = await embedBatch(chunks.map((c) => c.content))
    }

    // Delete existing chunks (re-ingestion support)
    await prisma.knowledgeChunk.deleteMany({ where: { documentId } })

    // Insert chunks in batches of 50
    // Prisma cannot write Unsupported("vector") fields directly — use $executeRaw for embeddings
    for (let i = 0; i < chunks.length; i += 50) {
      const batch = chunks.slice(i, i + 50)

      // Create chunks without embedding first
      await prisma.$transaction(
        batch.map((chunk, j) =>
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
      data: { status: 'FAILED', error: message },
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
