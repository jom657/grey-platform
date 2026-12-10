import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'

/** Same result shapes as the `/api/mcp` route. */
export function ok(data: unknown) {
  return { content: [{ type: 'text' as const, text: JSON.stringify(data, null, 2) }] }
}
export function err(message: string) {
  return { content: [{ type: 'text' as const, text: `Error: ${message}` }], isError: true }
}

export type AgentToolServer = Pick<McpServer, 'tool'>

/** Largest JSON a tool returns inline; past this a tool cuts rows or attaches a file. */
export const MAX_INLINE_CHARS = 50_000
export const AGENT_FILE_MAX_BYTES = 25 * 1024 * 1024
export const AGENT_FILE_MAX_COUNT = 5

export type AgentFile = { name: string; mimeType: string; bytes: Buffer }

export type ToolContent =
  | { type: 'text'; text: string }
  | { type: 'resource'; resource: { uri: string; mimeType: string; blob: string } }

/** Contract C1: 1-100 chars of [A-Za-z0-9._-], no leading dot, no "..". */
const TOOL_FILE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/
export function isToolFileName(name: string): boolean {
  return TOOL_FILE_NAME.test(name) && !name.includes('..')
}

/** A safe C1 file name from free text (a Drive file name, say), or `fallback` when nothing usable is left. */
export function toAgentFileName(raw: string, fallback: string): string {
  const cleaned = raw
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/\.{2,}/g, '.')
    .replace(/^[^A-Za-z0-9]+/, '')
  if (!/[A-Za-z0-9]/.test(cleaned)) return fallback
  if (cleaned.length <= 100) return cleaned
  const ext = cleaned.match(/\.[A-Za-z0-9]{1,10}$/)?.[0] ?? ''
  return cleaned.slice(0, 100 - ext.length) + ext
}

/** A tool result: summary text first (old sidecars show only this), the data as JSON, then the files as C1 resource blocks. Throws on a rule break (a programming error). */
export function fileResult(summary: string, files: AgentFile[], data?: unknown): { content: ToolContent[] } {
  if (files.length > AGENT_FILE_MAX_COUNT) throw new Error(`fileResult: more than ${AGENT_FILE_MAX_COUNT} files`)
  for (const f of files) {
    if (!isToolFileName(f.name)) throw new Error(`fileResult: bad file name ${JSON.stringify(f.name)}`)
    if (f.bytes.length > AGENT_FILE_MAX_BYTES) throw new Error(`fileResult: ${f.name} is over ${AGENT_FILE_MAX_BYTES} bytes`)
  }
  const content: ToolContent[] = [{ type: 'text', text: summary }]
  if (data !== undefined) content.push({ type: 'text', text: JSON.stringify(data, null, 2) })
  for (const f of files) {
    content.push({ type: 'resource', resource: { uri: `agent-file:///${f.name}`, mimeType: f.mimeType, blob: f.bytes.toString('base64') } })
  }
  return { content }
}

/** RFC 4180: fields with a comma, quote, CR or LF are quoted with quotes doubled; "\n" line ends; null is empty. */
export function toCsv(headers: string[], rows: (string | number | null)[][]): string {
  const field = (v: string | number | null) => {
    if (v === null) return ''
    const t = String(v)
    return /[",\r\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t
  }
  return [headers, ...rows].map((r) => r.map(field).join(',') + '\n').join('')
}

/** The longest prefix of `rows` whose wrapped JSON (as `ok()` prints it) fits MAX_INLINE_CHARS. */
export function fitRows<T>(rows: T[], wrap: (rows: T[]) => unknown): { kept: T[]; cut: boolean } {
  const fits = (n: number) => JSON.stringify(wrap(rows.slice(0, n)), null, 2).length <= MAX_INLINE_CHARS
  if (fits(rows.length)) return { kept: rows, cut: false }
  let lo = 0
  let hi = rows.length - 1
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2)
    if (fits(mid)) lo = mid
    else hi = mid - 1
  }
  return { kept: rows.slice(0, lo), cut: true }
}
