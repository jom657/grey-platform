import { get_encoding } from 'tiktoken'

export interface Chunk {
  content: string
  tokenCount: number
  index: number
}

const encoder = get_encoding('cl100k_base')

export function countTokens(text: string): number {
  return encoder.encode(text).length
}

export function chunkText(
  text: string,
  maxTokens = 512,
  overlap = 50
): Chunk[] {
  const tokens = encoder.encode(text)
  if (tokens.length === 0) return []

  const chunks: Chunk[] = []
  let start = 0
  let index = 0

  while (start < tokens.length) {
    const end = Math.min(start + maxTokens, tokens.length)
    const slice = tokens.slice(start, end)
    // decode back to string
    const content = new TextDecoder().decode(encoder.decode(slice)).trim()
    if (content) {
      chunks.push({ content, tokenCount: slice.length, index })
      index++
    }
    if (end >= tokens.length) break
    start = end - overlap
  }

  return chunks
}
