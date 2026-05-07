export interface WebSearchResult {
  title: string
  url: string
  content: string
  score?: number
}

export async function searchWeb(query: string): Promise<WebSearchResult[]> {
  const tavilyKey = process.env.TAVILY_API_KEY
  const braveKey = process.env.BRAVE_SEARCH_API_KEY

  if (tavilyKey) {
    return searchViaTavily(query, tavilyKey)
  }
  if (braveKey) {
    return searchViaBrave(query, braveKey)
  }
  throw new Error('No web search API configured. Add TAVILY_API_KEY or BRAVE_SEARCH_API_KEY to your environment.')
}

async function searchViaTavily(query: string, apiKey: string): Promise<WebSearchResult[]> {
  const res = await fetch('https://api.tavily.com/search', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      api_key: apiKey,
      query,
      search_depth: 'basic',
      include_answer: false,
      max_results: 6,
    }),
  })
  if (!res.ok) throw new Error(`Tavily search failed: ${res.status} ${await res.text()}`)
  const data = await res.json()
  return (data.results ?? []).map((r: { title: string; url: string; content: string; score?: number }) => ({
    title: r.title,
    url: r.url,
    content: r.content,
    score: r.score,
  }))
}

async function searchViaBrave(query: string, apiKey: string): Promise<WebSearchResult[]> {
  const url = `https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(query)}&count=6`
  const res = await fetch(url, {
    headers: { 'Accept': 'application/json', 'X-Subscription-Token': apiKey },
  })
  if (!res.ok) throw new Error(`Brave search failed: ${res.status}`)
  const data = await res.json()
  return (data.web?.results ?? []).map((r: { title: string; url: string; description: string }) => ({
    title: r.title,
    url: r.url,
    content: r.description,
  }))
}

export function formatWebResultsForPrompt(results: WebSearchResult[]): string {
  if (results.length === 0) return ''
  const lines = results.map(
    (r, i) => `[${i + 1}] **${r.title}**\nURL: ${r.url}\n${r.content}`
  )
  return (
    `## 🌐 Web Search Results\n` +
    `The following results were retrieved from the web. Cite specific sources using their URL when you reference them.\n\n` +
    lines.join('\n\n')
  )
}
