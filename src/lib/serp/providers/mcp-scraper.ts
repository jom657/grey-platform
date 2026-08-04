import type { SerpResult } from '../types'

function domainFromUrl(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return ''
  }
}

// Parse MCP Scraper's /harvest/sync response into normalized rows.
// Rows without a usable url are dropped; missing fields default safely.
export function parseMcpScraperResponse(json: unknown): SerpResult[] {
  const rows = (json as { organicResults?: unknown })?.organicResults
  if (!Array.isArray(rows)) return []
  const out: SerpResult[] = []
  for (const r of rows) {
    const url = typeof r?.url === 'string' ? r.url : ''
    if (!url) continue
    out.push({
      position: typeof r.position === 'number' ? r.position : 0,
      title: typeof r.title === 'string' ? r.title : '',
      url,
      domain: typeof r.domain === 'string' && r.domain ? r.domain : domainFromUrl(url),
      snippet: typeof r.snippet === 'string' ? r.snippet : '',
    })
  }
  return out
}

// Live call. MCP Scraper auto-retries captchas internally; a `status:captcha`
// body just yields no organicResults, which we treat as "no hits", not an error.
export async function mcpScraperSearch(query: string, gl = 'us'): Promise<SerpResult[]> {
  const key = process.env.MCP_SCRAPER_KEY
  if (!key) throw new Error('MCP_SCRAPER_KEY is not set')
  const res = await fetch('https://mcpscraper.dev/harvest/sync', {
    method: 'POST',
    headers: { 'x-api-key': key, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query, gl }),
    signal: AbortSignal.timeout(120_000),
  })
  if (!res.ok) throw new Error(`MCP Scraper HTTP ${res.status}`)
  return parseMcpScraperResponse(await res.json())
}
