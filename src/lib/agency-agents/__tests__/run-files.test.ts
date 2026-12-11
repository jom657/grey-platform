// Run files (contract C2): stored files first, then the large files the sidecar keeps for 7 days.
// The sidecar is mocked; the tenant store is a small fake of tenantDb.
const sidecarGet = jest.fn()
jest.mock('@/lib/agents/skills/sidecar-request', () => ({
  sidecarGet: (...a: unknown[]) => sidecarGet(...a),
  sidecarRefusal: jest.requireActual('@/lib/agents/skills/sidecar-request').sidecarRefusal,
}))

import type { TenantDb } from '@/lib/tenant/db'
import { fetchLargeRunFile, LARGE_FILE_DAYS, largeFileExpiresAt, loadRunFile, mimeTypeFor, storedLargeFiles } from '../run-files'

type Row = Record<string, unknown>
const SHA = 'b'.repeat(64)
const FINISHED = new Date('2026-12-09T10:00:00Z')

const files: Row[] = []
const messages: Row[] = []
const fileFindFirst = jest.fn(async (a: { where: Row }) => files.find((f) => Object.entries(a.where).every(([k, v]) => f[k] === v)) ?? null)
const msgFindFirst = jest.fn(async (a: { where: Row }) => messages.find((m) => Object.entries(a.where).every(([k, v]) => m[k] === v)) ?? null)
const db = {
  agentFile: { findFirst: fileFindFirst },
  agentChatMessage: { findFirst: msgFindFirst },
} as unknown as TenantDb

beforeEach(() => {
  jest.clearAllMocks()
  files.length = 0
  messages.length = 0
  files.push({ chatId: 'chat1', messageId: 'm1', name: 'plan.md', mimeType: 'text/markdown', data: Buffer.from('# Plan') })
  messages.push({
    id: 'm1',
    chatId: 'chat1',
    finishedAt: FINISHED,
    createdAt: FINISHED,
    largeFiles: [
      { name: 'plan.md', size: 9_000_000, sha256: SHA },
      { name: 'site.zip', size: 40_000_000, sha256: SHA, driveFileId: 'D1', driveUrl: 'https://drive.google.com/file/d/D1/view' },
    ],
  })
})

describe('largeFileExpiresAt / mimeTypeFor', () => {
  it('keeps a large file 7 days from the end of the run', () => {
    expect(LARGE_FILE_DAYS).toBe(7)
    expect(largeFileExpiresAt(FINISHED).toISOString()).toBe('2026-12-16T10:00:00.000Z')
  })

  it('knows the common office, media and archive types', () => {
    expect(mimeTypeFor('a.md')).toBe('text/markdown')
    expect(mimeTypeFor('a.PDF')).toBe('application/pdf')
    expect(mimeTypeFor('a.gif')).toBe('image/gif')
    expect(mimeTypeFor('a.mp4')).toBe('video/mp4')
    expect(mimeTypeFor('a.mov')).toBe('video/quicktime')
    expect(mimeTypeFor('a.zip')).toBe('application/zip')
    expect(mimeTypeFor('a.docx')).toBe('application/vnd.openxmlformats-officedocument.wordprocessingml.document')
    expect(mimeTypeFor('a.xlsx')).toBe('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    expect(mimeTypeFor('a.pptx')).toBe('application/vnd.openxmlformats-officedocument.presentationml.presentation')
    expect(mimeTypeFor('noext')).toBe('application/octet-stream')
  })

  it('storedLargeFiles keeps the Drive fields of valid entries only', () => {
    expect(storedLargeFiles(messages[0].largeFiles)).toEqual([
      { name: 'plan.md', size: 9_000_000, sha256: SHA },
      { name: 'site.zip', size: 40_000_000, sha256: SHA, driveFileId: 'D1', driveUrl: 'https://drive.google.com/file/d/D1/view' },
    ])
    expect(storedLargeFiles([{ name: '../x', size: 1, sha256: SHA }, 'x'])).toEqual([])
    expect(storedLargeFiles(null)).toEqual([])
  })
})

describe('loadRunFile', () => {
  it('loadRunFile prefers stored', async () => {
    const f = await loadRunFile(db, { chatId: 'chat1', messageId: 'm1' }, 'plan.md')
    expect(f).toEqual({ kind: 'stored', name: 'plan.md', mimeType: 'text/markdown', data: Buffer.from('# Plan') })
    expect(msgFindFirst).not.toHaveBeenCalled()
  })

  it('loadRunFile finds a large file', async () => {
    const f = await loadRunFile(db, { chatId: 'chat1', messageId: 'm1' }, 'site.zip')
    expect(f).toEqual({ kind: 'large', name: 'site.zip', size: 40_000_000, sha256: SHA, expiresAt: new Date('2026-12-16T10:00:00Z') })
    // Only the same chat's message.
    expect(await loadRunFile(db, { chatId: 'chat2', messageId: 'm1' }, 'site.zip')).toBeNull()
    expect(await loadRunFile(db, { chatId: 'chat1', messageId: 'm1' }, 'nope.zip')).toBeNull()
  })

  it('null messageId gives null', async () => {
    expect(await loadRunFile(db, { chatId: 'chat1', messageId: null }, 'plan.md')).toBeNull()
    expect(fileFindFirst).not.toHaveBeenCalled()
    expect(msgFindFirst).not.toHaveBeenCalled()
  })
})

describe('fetchLargeRunFile', () => {
  it('fetchLargeRunFile 404 is null', async () => {
    sidecarGet.mockResolvedValue(new Response('gone', { status: 404 }))
    expect(await fetchLargeRunFile('m1', 'report v2.pdf')).toBeNull()
    expect(sidecarGet.mock.calls[0][0]).toBe('/agent-files/m1/report%20v2.pdf')
  })

  it('200 gives the body, the size and the sha; the signal is passed on', async () => {
    sidecarGet.mockResolvedValue(new Response('hello', { status: 200, headers: { 'Content-Length': '5', 'X-Sha256': SHA } }))
    const ctl = new AbortController()
    const r = await fetchLargeRunFile('m1', 'site.zip', { signal: ctl.signal })
    expect(r?.size).toBe(5)
    expect(r?.sha256).toBe(SHA)
    expect(await new Response(r!.body).text()).toBe('hello')
    expect(sidecarGet.mock.calls[0][1]).toEqual({ signal: ctl.signal })
  })

  it('any other status, or a 200 without a sha, throws', async () => {
    sidecarGet.mockResolvedValue(new Response('no', { status: 401 }))
    await expect(fetchLargeRunFile('m1', 'site.zip')).rejects.toThrow(/credentials/)
    sidecarGet.mockResolvedValue(new Response('x', { status: 200, headers: { 'Content-Length': '1' } }))
    await expect(fetchLargeRunFile('m1', 'site.zip')).rejects.toThrow(/X-Sha256/)
  })
})
