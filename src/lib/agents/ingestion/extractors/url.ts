export async function extractUrl(url: string): Promise<string> {
  const res = await fetch(url, {
    headers: { 'User-Agent': 'MagnetOS-KB-Ingester/1.0' },
    signal: AbortSignal.timeout(15_000),
  })
  if (!res.ok) throw new Error(`Failed to fetch URL: ${res.status} ${res.statusText}`)

  const contentType = res.headers.get('content-type') ?? ''
  const html = await res.text()

  if (!contentType.includes('text/html')) return html.trim()

  // Strip HTML tags and collapse whitespace
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, ' ')
    .trim()
}

export function extractTxt(buffer: Buffer): string {
  return buffer.toString('utf-8').trim()
}
