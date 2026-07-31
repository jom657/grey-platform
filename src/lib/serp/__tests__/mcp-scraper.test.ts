import { parseMcpScraperResponse } from '../providers/mcp-scraper'

describe('parseMcpScraperResponse', () => {
  it('maps organicResults into normalized SerpResult[]', () => {
    const raw = {
      organicResults: [
        { position: 1, title: 'Who do you use for garage door repair?', url: 'https://reddit.com/r/mesa/x', domain: 'reddit.com', snippet: 'Looking for a recommendation...' },
        { position: 2, title: 'Best HVAC', url: 'https://facebook.com/groups/y', domain: 'facebook.com', snippet: 'anyone know a good...' },
      ],
    }
    const out = parseMcpScraperResponse(raw)
    expect(out).toHaveLength(2)
    expect(out[0]).toEqual({
      position: 1,
      title: 'Who do you use for garage door repair?',
      url: 'https://reddit.com/r/mesa/x',
      domain: 'reddit.com',
      snippet: 'Looking for a recommendation...',
    })
  })

  it('returns [] when organicResults is missing or not an array', () => {
    expect(parseMcpScraperResponse({})).toEqual([])
    expect(parseMcpScraperResponse({ organicResults: null })).toEqual([])
    expect(parseMcpScraperResponse('nope')).toEqual([])
  })

  it('drops rows missing a url and defaults missing fields', () => {
    const raw = { organicResults: [{ title: 'x' }, { url: 'https://reddit.com/z', title: 'z' }] }
    const out = parseMcpScraperResponse(raw)
    expect(out).toHaveLength(1)
    expect(out[0].url).toBe('https://reddit.com/z')
    expect(out[0].domain).toBe('reddit.com') // derived from url when absent
    expect(out[0].snippet).toBe('')
  })
})
