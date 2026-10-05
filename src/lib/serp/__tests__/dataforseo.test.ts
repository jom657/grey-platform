import { parseDataForSeoResponse, isDataForSeoTransient } from '../providers/dataforseo'

// DataForSEO live/advanced nests organic rows under tasks[0].result[0].items[].
const wrap = (items: unknown, status_code = 20000) => ({
  status_code: 20000,
  tasks: [{ status_code, result: [{ items }] }],
})

describe('parseDataForSeoResponse', () => {
  it('maps organic items into normalized SerpResult[]', () => {
    const raw = wrap([
      {
        type: 'organic',
        rank_absolute: 1,
        title: 'Frustrated with our Sandpoint well : r/Plumbing',
        url: 'https://www.reddit.com/r/Plumbing/comments/16kq3hd/x/',
        domain: 'reddit.com',
        description: 'Does anyone have any idea...',
      },
      {
        type: 'organic',
        rank_absolute: 2,
        title: 'Best HVAC',
        url: 'https://facebook.com/groups/y',
        domain: 'facebook.com',
        description: 'anyone know a good...',
      },
    ])
    const out = parseDataForSeoResponse(raw)
    expect(out).toHaveLength(2)
    expect(out[0]).toEqual({
      position: 1,
      title: 'Frustrated with our Sandpoint well : r/Plumbing',
      url: 'https://www.reddit.com/r/Plumbing/comments/16kq3hd/x/',
      domain: 'reddit.com',
      snippet: 'Does anyone have any idea...',
    })
  })

  it('skips non-organic items (ads, PAA, etc.)', () => {
    const raw = wrap([
      { type: 'paid', rank_absolute: 1, url: 'https://ad.example/x' },
      { type: 'organic', rank_absolute: 2, title: 'z', url: 'https://reddit.com/z', domain: 'reddit.com', description: 's' },
    ])
    const out = parseDataForSeoResponse(raw)
    expect(out).toHaveLength(1)
    expect(out[0].url).toBe('https://reddit.com/z')
  })

  it('drops organic rows missing a url and derives domain from url', () => {
    const raw = wrap([
      { type: 'organic', title: 'x' },
      { type: 'organic', url: 'https://www.reddit.com/z', title: 'z' },
    ])
    const out = parseDataForSeoResponse(raw)
    expect(out).toHaveLength(1)
    expect(out[0].domain).toBe('reddit.com')
    expect(out[0].snippet).toBe('')
  })

  it('returns [] when items is missing or not an array', () => {
    expect(parseDataForSeoResponse(wrap(undefined))).toEqual([])
    expect(parseDataForSeoResponse(wrap(null))).toEqual([])
    expect(parseDataForSeoResponse({})).toEqual([])
    expect(parseDataForSeoResponse('nope')).toEqual([])
  })
})

describe('isDataForSeoTransient', () => {
  it('is true for a non-20000 task status (e.g. Internal SE Server Error)', () => {
    expect(isDataForSeoTransient(wrap([], 40400))).toBe(true)
  })

  it('is false for a clean 20000 task (genuinely empty SERP)', () => {
    expect(isDataForSeoTransient(wrap([], 20000))).toBe(false)
    expect(isDataForSeoTransient({})).toBe(false)
  })
})
