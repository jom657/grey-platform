import prisma from '@/lib/prisma'
import type { SerpResult } from './types'
import { mcpScraperSearch } from './providers/mcp-scraper'
import { dataForSeoSerpSearch } from './providers/dataforseo'

export type { SerpResult } from './types'

// Reads the admin-selected SERP provider from the SystemSettings singleton.
export async function getSerpProvider(): Promise<string> {
  const s = await prisma.systemSettings.upsert({
    where: { id: 'singleton' },
    update: {},
    create: { id: 'singleton' },
    select: { defaultSerpProvider: true },
  })
  return s.defaultSerpProvider
}

// Dispatch a SERP query to the configured (or overridden) provider.
export async function serpSearch(
  query: string,
  opts: { provider?: string; gl?: string } = {},
): Promise<SerpResult[]> {
  const provider = opts.provider ?? (await getSerpProvider())
  switch (provider) {
    case 'DATAFORSEO':
      return dataForSeoSerpSearch(query, opts.gl ?? 'us')
    case 'MCP_SCRAPER':
      return mcpScraperSearch(query, opts.gl ?? 'us')
    default:
      throw new Error(`Unknown SERP provider: ${provider}`)
  }
}
