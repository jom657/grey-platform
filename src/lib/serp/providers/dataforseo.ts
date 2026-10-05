import type { SerpResult } from '../types'
import { dfsPost, isDataForSeoConfigured } from '@/lib/dataforseo/client'

function domainFromUrl(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return ''
  }
}

// Minimal gl → DataForSEO location_code map. DataForSEO wants a numeric
// location_code (or location_name); gl is a 2-letter country code. Unknown
// codes fall back to the US (2840) — the Forum Mentions queries are US-centric.
const LOCATION_CODE: Record<string, number> = {
  us: 2840,
  gb: 2826,
  uk: 2826,
  ca: 2124,
  au: 2036,
}

// DataForSEO SERP "live/advanced" nests organic rows under
// tasks[0].result[0].items[], each with type, rank_absolute, title, url,
// domain, description. We keep only organic rows that carry a url.
export function parseDataForSeoResponse(json: unknown): SerpResult[] {
  const items = (json as { tasks?: Array<{ result?: Array<{ items?: unknown }> }> })
    ?.tasks?.[0]?.result?.[0]?.items
  if (!Array.isArray(items)) return []
  const out: SerpResult[] = []
  for (const r of items) {
    if (r?.type !== 'organic') continue
    const url = typeof r?.url === 'string' ? r.url : ''
    if (!url) continue
    out.push({
      position: typeof r.rank_absolute === 'number' ? r.rank_absolute : 0,
      title: typeof r.title === 'string' ? r.title : '',
      url,
      domain: typeof r.domain === 'string' && r.domain ? r.domain : domainFromUrl(url),
      snippet: typeof r.description === 'string' ? r.description : '',
    })
  }
  return out
}

// A task-level error that isn't a clean "20000 Ok." — e.g. DataForSEO's flaky
// "Internal SE Server Error." on ultra-narrow dorks. These clear on a fresh
// call, so we retry them (mirrors the mcp-scraper degraded-retry). Auth/quota
// errors (top-level status_code >= 40000) are thrown by dfsPost and never reach
// here, so they don't get retried.
export function isDataForSeoTransient(json: unknown): boolean {
  const task = (json as { tasks?: Array<{ status_code?: number }> })?.tasks?.[0]
  const code = task?.status_code
  return typeof code === 'number' && code !== 20000
}

// Live call. Retries when DataForSEO returns an empty result with a transient
// task-level error (its search-engine side occasionally 500s on complex dorks;
// a fresh call usually succeeds). A genuinely empty SERP (task 20000, 0 rows)
// returns [] immediately.
export async function dataForSeoSerpSearch(query: string, gl = 'us'): Promise<SerpResult[]> {
  if (!isDataForSeoConfigured()) {
    throw new Error('DATAFORSEO_LOGIN / DATAFORSEO_PASSWORD are not set')
  }

  const body = [
    {
      keyword: query,
      location_code: LOCATION_CODE[gl.toLowerCase()] ?? LOCATION_CODE.us,
      language_code: 'en',
      device: 'desktop',
      depth: 20,
    },
  ]

  const MAX_ATTEMPTS = 3
  let lastErr: Error | null = null

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    let json: unknown
    try {
      json = await dfsPost('/v3/serp/google/organic/live/advanced', body)
    } catch (e) {
      lastErr = e instanceof Error ? e : new Error(String(e))
      if (attempt === MAX_ATTEMPTS) throw lastErr
      continue
    }

    const results = parseDataForSeoResponse(json)
    if (results.length > 0) return results
    // Empty: retry only on a transient task-level error; a clean empty SERP
    // (task 20000) returns [] right away.
    if (!isDataForSeoTransient(json) || attempt === MAX_ATTEMPTS) return results
  }
  return []
}
