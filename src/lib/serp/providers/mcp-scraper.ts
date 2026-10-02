import type { SerpResult } from '../types'

function domainFromUrl(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return ''
  }
}

// mcpscraper /harvest/sync wraps everything under `result`, e.g.
// { job_id, status, result: { organicResults: [...], diagnostics: {...} } }.
// Reach into `result.organicResults`, falling back to a top-level field for
// forward-compat. Rows without a usable url are dropped; missing fields default.
export function parseMcpScraperResponse(json: unknown): SerpResult[] {
  const root = json as { result?: { organicResults?: unknown }; organicResults?: unknown }
  const rows = root?.result?.organicResults ?? root?.organicResults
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

// mcpscraper flags a captcha/empty-SERP run as degraded and asks us to retry.
// A fresh /harvest/sync call typically clears the transient Google bot-wall.
export function isDegradedResponse(json: unknown): boolean {
  const d = (json as { result?: { diagnostics?: { retryRecommended?: unknown; degradedResult?: unknown } } })
    ?.result?.diagnostics
  return d?.retryRecommended === true || d?.degradedResult === true
}

// Live call. Retries when mcpscraper returns a degraded (captcha'd) empty SERP —
// its own bot-wall is transient and a fresh call usually succeeds.
export async function mcpScraperSearch(query: string, gl = 'us'): Promise<SerpResult[]> {
  const key = process.env.MCP_SCRAPER_KEY
  if (!key) throw new Error('MCP_SCRAPER_KEY is not set')

  const MAX_ATTEMPTS = 3
  let lastErr: Error | null = null

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    let json: unknown
    try {
      const res = await fetch('https://mcpscraper.dev/harvest/sync', {
        method: 'POST',
        headers: { 'x-api-key': key, 'Content-Type': 'application/json' },
        body: JSON.stringify({ query, gl }),
        signal: AbortSignal.timeout(120_000),
      })
      if (!res.ok) throw new Error(`MCP Scraper HTTP ${res.status}`)
      json = await res.json()
    } catch (e) {
      lastErr = e instanceof Error ? e : new Error(String(e))
      if (attempt === MAX_ATTEMPTS) throw lastErr
      continue
    }

    const results = parseMcpScraperResponse(json)
    if (results.length > 0) return results
    // Empty. Retry only when mcpscraper says the run was degraded (captcha);
    // a genuinely empty SERP (no degradation) returns [] immediately.
    if (!isDegradedResponse(json) || attempt === MAX_ATTEMPTS) return results
  }
  return []
}

export type SerpExtras = { paa: string[]; aiOverview: { detected: boolean; citations: string[] } | null }

const textOf = (v: unknown, keys: string[]): string | null => {
  if (typeof v === 'string') return v
  for (const k of keys) {
    const x = (v as Record<string, unknown> | null)?.[k]
    if (typeof x === 'string') return x
  }
  return null
}

// kw-weakness-finder "Live data via MCP Scraper": result.flat[] = People Also Ask,
// result.aiOverview = { detected, citations[] }. Shapes vary, so read defensively.
export function parseMcpScraperExtras(json: unknown): SerpExtras {
  const res = (json as { result?: { flat?: unknown; aiOverview?: unknown } })?.result ?? {}
  const flat = Array.isArray(res.flat) ? res.flat : []
  const paa = [
    ...new Set(
      flat
        .map((f) => textOf(f, ['question', 'title'])?.trim())
        .filter((q): q is string => !!q),
    ),
  ].slice(0, 10)
  const ai = res.aiOverview as { detected?: unknown; citations?: unknown } | undefined
  const aiOverview = ai
    ? {
        detected: ai.detected === true,
        citations: (Array.isArray(ai.citations) ? ai.citations : [])
          .map((c) => textOf(c, ['url', 'domain']))
          .filter((c): c is string => !!c)
          .slice(0, 10),
      }
    : null
  return { paa, aiOverview }
}

/** People Also Ask + AI Overview for one query. null when MCP_SCRAPER_KEY is unset or the call fails (optional data). */
export async function mcpScraperExtras(query: string, gl = 'us', timeoutMs = 45_000): Promise<SerpExtras | null> {
  const key = process.env.MCP_SCRAPER_KEY
  if (!key) return null
  try {
    const res = await fetch('https://mcpscraper.dev/harvest/sync', {
      method: 'POST',
      headers: { 'x-api-key': key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ query, gl, maxQuestions: 30 }),
      // Optional extras: never let a slow scrape hold up the blog run.
      signal: AbortSignal.timeout(timeoutMs),
    })
    if (!res.ok) return null
    return parseMcpScraperExtras(await res.json())
  } catch {
    return null
  }
}
