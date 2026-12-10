/**
 * @jest-environment node
 */
jest.mock('@modelcontextprotocol/sdk/server/mcp.js', () => ({}))
import { fileResult, toAgentFileName, toCsv, fitRows, AGENT_FILE_MAX_BYTES, MAX_INLINE_CHARS } from '../mcp/tool-kit'

it('fileResult puts the summary first, then data, then a C1 resource block', () => {
  const r = fileResult('Search Console: 3 rows. Saved as CSV.', [{ name: 'gsc.csv', mimeType: 'text/csv', bytes: Buffer.from('a,b\n1,2\n') }], { rows: 3 })
  expect(r.content[0]).toEqual({ type: 'text', text: 'Search Console: 3 rows. Saved as CSV.' })
  expect(JSON.parse((r.content[1] as { text: string }).text)).toEqual({ rows: 3 })
  expect(r.content[2]).toEqual({ type: 'resource', resource: { uri: 'agent-file:///gsc.csv', mimeType: 'text/csv', blob: Buffer.from('a,b\n1,2\n').toString('base64') } })
})
it('fileResult without data has no JSON block', () => {
  const r = fileResult('s', [{ name: 'a.txt', mimeType: 'text/plain', bytes: Buffer.from('x') }])
  expect(r.content.map((c) => c.type)).toEqual(['text', 'resource'])
})
it('fileResult refuses bad names, a sixth file and a file over 25 MB', () => {
  for (const name of ['.env', 'a/b.csv', '../x', 'a..b', '', 'x'.repeat(101)]) expect(() => fileResult('s', [{ name, mimeType: 'text/plain', bytes: Buffer.from('x') }])).toThrow()
  expect(() => fileResult('s', [{ name: 'x'.repeat(100), mimeType: 'text/plain', bytes: Buffer.from('x') }])).not.toThrow()
  expect(() => fileResult('s', Array.from({ length: 6 }, (_, i) => ({ name: `f${i}.txt`, mimeType: 'text/plain', bytes: Buffer.from('x') })))).toThrow()
  expect(() => fileResult('s', [{ name: 'big.bin', mimeType: 'application/octet-stream', bytes: Buffer.alloc(AGENT_FILE_MAX_BYTES + 1) }])).toThrow()
})
it('toAgentFileName makes a safe name or falls back', () => {
  expect(toAgentFileName('Q3 report (final).pdf', 'f.pdf')).toBe('Q3-report-final-.pdf')
  expect(toAgentFileName('..hidden', 'f.txt')).toBe('hidden')
  expect(toAgentFileName('///', 'drive-file-abc.bin')).toBe('drive-file-abc.bin')
  const long = toAgentFileName(`${'a'.repeat(200)}.pdf`, 'f.pdf')
  expect(long).toHaveLength(100)
  expect(long.endsWith('.pdf')).toBe(true)
})
it('toCsv quotes commas, quotes and new lines', () => {
  expect(toCsv(['q', 'n'], [['a,b', 1], ['say "hi"', null], ['x\ny', 2]])).toBe('q,n\n"a,b",1\n"say ""hi""",\n"x\ny",2\n')
})
it('fitRows keeps the longest prefix under the inline limit', () => {
  const rows = Array.from({ length: 300 }, () => ({ page: 'x'.repeat(400) }))
  const { kept, cut } = fitRows(rows, (r) => ({ rows: r }))
  expect(cut).toBe(true)
  expect(JSON.stringify({ rows: kept }, null, 2).length).toBeLessThanOrEqual(MAX_INLINE_CHARS)
  expect(JSON.stringify({ rows: rows.slice(0, kept.length + 1) }, null, 2).length).toBeGreaterThan(MAX_INLINE_CHARS)
  expect(fitRows([{ a: 1 }], (r) => ({ rows: r }))).toEqual({ kept: [{ a: 1 }], cut: false })
})
