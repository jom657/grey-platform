import { parseMcpScraperResponse, isDegradedResponse } from '../providers/mcp-scraper'

// mcpscraper /harvest/sync nests the SERP under `result.organicResults`.
const wrap = (organicResults: unknown, diagnostics?: unknown) => ({
  job_id: 'x',
  status: 'done',
  result: { organicResults, diagnostics },
})

describe('parseMcpScraperResponse', () => {
  it('maps nested result.organicResults into normalized SerpResult[]', () => {
    const raw = wrap([
      {
        position: 1,
        title: 'Frustrated with our Sandpoint well : r/Plumbing',
        url: 'https://www.reddit.com/r/Plumbing/comments/16kq3hd/x/',
        domain: 'reddit.com',
        snippet: 'Does anyone have any idea...',
      },
      { position: 2, title: 'Best HVAC', url: 'https://facebook.com/groups/y', domain: 'facebook.com', snippet: 'anyone know a good...' },
    ])
    const out = parseMcpScraperResponse(raw)
    expect(out).toHaveLength(2)
    expect(out[0]).toEqual({
      position: 1,
      title: 'Frustrated with our Sandpoint well : r/Plumbing',
      url: 'https://www.reddit.com/r/Plumbing/comments/16kq3hd/x/',
      domain: 'reddit.com',
      snippet: 'Does anyone have any idea...',
    })
  })

  it('falls back to a top-level organicResults if present', () => {
    const raw = { organicResults: [{ position: 1, title: 't', url: 'https://reddit.com/z', domain: 'reddit.com', snippet: 's' }] }
    expect(parseMcpScraperResponse(raw)).toHaveLength(1)
  })

  it('returns [] when organicResults is missing or not an array', () => {
    expect(parseMcpScraperResponse(wrap(undefined))).toEqual([])
    expect(parseMcpScraperResponse(wrap(null))).toEqual([])
    expect(parseMcpScraperResponse('nope')).toEqual([])
    expect(parseMcpScraperResponse({})).toEqual([])
  })

  it('drops rows missing a url and defaults missing fields, deriving domain from url', () => {
    const raw = wrap([{ title: 'x' }, { url: 'https://www.reddit.com/z', title: 'z' }])
    const out = parseMcpScraperResponse(raw)
    expect(out).toHaveLength(1)
    expect(out[0].url).toBe('https://www.reddit.com/z')
    expect(out[0].domain).toBe('reddit.com')
    expect(out[0].snippet).toBe('')
  })
})

describe('isDegradedResponse', () => {
  it('is true when diagnostics.retryRecommended or degradedResult', () => {
    expect(isDegradedResponse(wrap([], { retryRecommended: true }))).toBe(true)
    expect(isDegradedResponse(wrap([], { degradedResult: true }))).toBe(true)
  })

  it('is false for a complete response', () => {
    expect(isDegradedResponse(wrap([{ url: 'https://reddit.com/a' }], { retryRecommended: false }))).toBe(false)
    expect(isDegradedResponse({})).toBe(false)
  })
})
