/**
 * @jest-environment node
 */
import { existsSync } from 'fs'
import { readdir, writeFile } from 'fs/promises'
import { tmpdir } from 'os'
import path from 'path'

type Row = {
  id: string
  agencyId: string
  clientAccountId: string
  name: string
  mimeType: string
  status: string
  driveFileId: string | null
  transcriptStatus: string
  transcriptDriveFileId: string | null
  transcriptError: string | null
  updatedAt: Date
}
const ROWS: Row[] = []
const writes: { agencyId: string; data: Partial<Row> }[] = []

type Cond = unknown
function test1(value: unknown, cond: Cond): boolean {
  if (cond && typeof cond === 'object' && !(cond instanceof Date)) {
    const c = cond as Record<string, unknown>
    if ('startsWith' in c) return typeof value === 'string' && value.startsWith(c.startsWith as string)
    if ('lt' in c) return value instanceof Date && value < (c.lt as Date)
  }
  return value === cond
}
function matches(r: Row, where: Record<string, unknown>): boolean {
  return Object.entries(where).every(([k, v]) => {
    if (k === 'OR') return (v as Record<string, unknown>[]).some((w) => matches(r, w))
    return test1(r[k as keyof Row], v)
  })
}
function table(rows: () => Row[], agencyId: string) {
  return {
    updateMany: async ({ where, data }: { where: Record<string, unknown>; data: Partial<Row> }) => {
      const hit = rows().filter((r) => matches(r, where))
      for (const r of hit) Object.assign(r, data, { updatedAt: new Date() })
      if (hit.length) writes.push({ agencyId, data })
      return { count: hit.length }
    },
    findFirst: async ({ where }: { where: Record<string, unknown> }) => rows().find((r) => matches(r, where)) ?? null,
  }
}
jest.mock('@/lib/tenant/db', () => ({
  tenantDb: (agencyId: string) => ({ clientFile: table(() => ROWS.filter((r) => r.agencyId === agencyId), agencyId) }),
}))
jest.mock('@/lib/prisma', () => ({ __esModule: true, default: { clientFile: table(() => ROWS, '*') } }))
jest.mock('@/lib/platform/outbound', () => ({ outboundAllowed: () => true }))
jest.mock('@/lib/platform/client-drive-read', () => ({ clientDriveRootFor: jest.fn() }))
jest.mock('@/lib/platform/client-drive', () => ({ DriveAccountError: class extends Error {} }))
jest.mock('@/lib/blog/video/drive', () => ({ ensureFolder: jest.fn(), uploadReplace: jest.fn(), downloadToFile: jest.fn() }))
jest.mock('@/lib/agents/ingestion/extractors/ffmpeg', () => ({ extractAudioToMp3: jest.fn(), splitAudio: jest.fn() }))
jest.mock('@/lib/agents/ingestion/extractors/transcribe', () => ({ transcribeFile: jest.fn() }))

import { MAX_SEGMENTS, TOO_LONG, TRANSCRIBE_FAILED, runTranscribeJob } from '../transcribe-job'
import { failStaleTranscripts } from '../files'

const row = (over: Partial<Row> = {}): Row => ({
  id: 'f1', agencyId: 'A', clientAccountId: 'cA', name: 'call.mp3', mimeType: 'audio/mpeg', status: 'STORED',
  driveFileId: 'drv1', transcriptStatus: 'QUEUED', transcriptDriveFileId: null, transcriptError: null, updatedAt: new Date(),
  ...over,
})

/** Fakes that touch a real temp dir: the download and audio steps write real files, split makes `n` pieces. */
function fakes(n: number) {
  const dirs: string[] = []
  const deps = {
    uploadFolderFor: jest.fn(async () => ({ folderId: 'uploads1' })),
    downloadToFile: jest.fn(async (_id: string, _owner: unknown, dest: string) => {
      dirs.push(path.dirname(dest))
      await writeFile(dest, 'source')
    }),
    extractAudioToMp3: jest.fn(async (_in: string, out: string) => writeFile(out, 'mp3')),
    splitAudio: jest.fn(async (_mp3: string, outDir: string, prefix: string) => {
      const out: string[] = []
      for (let i = 0; i < n; i++) {
        const p = path.join(outDir, `${prefix}_${String(i).padStart(3, '0')}.mp3`)
        await writeFile(p, 'piece')
        out.push(p)
      }
      return out
    }),
    transcribeFile: jest.fn(async (p: string) => `text of ${path.basename(p)}`),
    uploadReplace: jest.fn(async () => ({ id: 'tx1', url: 'https://drive.google.com/file/d/tx1/view' })),
  }
  return { deps, dirs }
}

beforeEach(() => {
  ROWS.length = 0
  writes.length = 0
  jest.spyOn(console, 'error').mockImplementation(() => {})
  jest.spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(() => jest.restoreAllMocks())

describe('runTranscribeJob', () => {
  it('transcribes three pieces in order, saves the joined text beside the recording and marks DONE', async () => {
    ROWS.push(row())
    const { deps, dirs } = fakes(3)
    deps.transcribeFile.mockImplementation(async (p: string) => ['one', 'two', 'three'][Number(path.basename(p).slice(-7, -4))])
    await runTranscribeJob({ agencyId: 'A', fileId: 'f1' }, deps)

    expect(deps.downloadToFile).toHaveBeenCalledWith('drv1', { clientAccountId: 'cA' }, expect.any(String), expect.objectContaining({ reason: 'agent-upload' }))
    expect(deps.transcribeFile.mock.calls.map((c) => path.basename(c[0]))).toEqual(['piece_000.mp3', 'piece_001.mp3', 'piece_002.mp3'])
    expect(deps.uploadReplace).toHaveBeenCalledWith(
      'uploads1', 'call.mp3.transcript.txt', 'text/plain', Buffer.from('one\n\ntwo\n\nthree', 'utf8'), { clientAccountId: 'cA' }, { reason: 'agent-upload' },
    )
    expect(ROWS[0]).toMatchObject({ transcriptStatus: 'DONE', transcriptDriveFileId: 'tx1', transcriptError: null })
    expect(path.dirname(dirs[0])).toBe(tmpdir())
    expect(existsSync(dirs[0])).toBe(false)
  })

  it(`refuses more than ${MAX_SEGMENTS} pieces as too long, without transcribing`, async () => {
    ROWS.push(row())
    const { deps, dirs } = fakes(13)
    await runTranscribeJob({ agencyId: 'A', fileId: 'f1' }, deps)
    expect(MAX_SEGMENTS).toBe(12)
    expect(deps.transcribeFile).not.toHaveBeenCalled()
    expect(deps.uploadReplace).not.toHaveBeenCalled()
    expect(ROWS[0]).toMatchObject({ transcriptStatus: 'FAILED', transcriptError: TOO_LONG })
    expect(TOO_LONG).toBe('This recording is too long to transcribe.')
    expect(existsSync(dirs[0])).toBe(false)
  })

  it('a transcription error marks FAILED with the public text and removes the temp dir', async () => {
    ROWS.push(row())
    const { deps, dirs } = fakes(2)
    deps.transcribeFile.mockRejectedValueOnce(new Error('provider said something long'))
    await runTranscribeJob({ agencyId: 'A', fileId: 'f1' }, deps)
    expect(ROWS[0]).toMatchObject({ transcriptStatus: 'FAILED', transcriptError: TRANSCRIBE_FAILED })
    expect(TRANSCRIBE_FAILED).toBe("The recording couldn't be transcribed.")
    expect(existsSync(dirs[0])).toBe(false)
    expect(await readdir(tmpdir()).then((n) => n.includes(path.basename(dirs[0])))).toBe(false)
  })

  it('a row of another agency is neither read nor written', async () => {
    ROWS.push(row({ agencyId: 'B' }))
    const { deps } = fakes(1)
    await runTranscribeJob({ agencyId: 'A', fileId: 'f1' }, deps)
    expect(deps.uploadFolderFor).not.toHaveBeenCalled()
    expect(deps.downloadToFile).not.toHaveBeenCalled()
    expect(writes).toEqual([])
    expect(ROWS[0]).toMatchObject({ transcriptStatus: 'QUEUED', transcriptError: null })
  })

  it('skips a row already DONE, a file not STORED and a non-recording', async () => {
    ROWS.push(row({ id: 'd', transcriptStatus: 'DONE' }), row({ id: 'u', status: 'UPLOADING' }), row({ id: 'p', mimeType: 'application/pdf' }))
    const { deps } = fakes(1)
    for (const fileId of ['d', 'u', 'p']) await runTranscribeJob({ agencyId: 'A', fileId }, deps)
    expect(deps.downloadToFile).not.toHaveBeenCalled()
    expect(writes).toEqual([])
  })

  it('two jobs for one file at once transcribe it exactly once', async () => {
    ROWS.push(row())
    const { deps } = fakes(1)
    await Promise.all([runTranscribeJob({ agencyId: 'A', fileId: 'f1' }, deps), runTranscribeJob({ agencyId: 'A', fileId: 'f1' }, deps)])
    expect(deps.downloadToFile).toHaveBeenCalledTimes(1)
    expect(deps.transcribeFile).toHaveBeenCalledTimes(1)
    expect(ROWS[0].transcriptStatus).toBe('DONE')
  })

  it('a Drive refusal marks FAILED and downloads nothing', async () => {
    ROWS.push(row())
    const { deps } = fakes(1)
    deps.uploadFolderFor.mockResolvedValueOnce({ refusal: 'drive_off' } as never)
    await runTranscribeJob({ agencyId: 'A', fileId: 'f1' }, deps)
    expect(deps.downloadToFile).not.toHaveBeenCalled()
    expect(ROWS[0]).toMatchObject({ transcriptStatus: 'FAILED', transcriptError: TRANSCRIBE_FAILED })
  })

  it('an empty transcript (silence) is saved as an empty file and is DONE', async () => {
    ROWS.push(row())
    const { deps } = fakes(1)
    deps.transcribeFile.mockResolvedValueOnce('   ')
    await runTranscribeJob({ agencyId: 'A', fileId: 'f1' }, deps)
    expect(deps.uploadReplace).toHaveBeenCalledWith('uploads1', 'call.mp3.transcript.txt', 'text/plain', Buffer.alloc(0), { clientAccountId: 'cA' }, { reason: 'agent-upload' })
    expect(ROWS[0].transcriptStatus).toBe('DONE')
  })

  it('never logs transcript text', async () => {
    ROWS.push(row())
    const { deps } = fakes(1)
    deps.transcribeFile.mockResolvedValueOnce('SECRET WORDS')
    deps.uploadReplace.mockRejectedValueOnce(new Error('drive broke'))
    await runTranscribeJob({ agencyId: 'A', fileId: 'f1' }, deps)
    const logged = [console.error, console.warn].flatMap((f) => (f as jest.Mock).mock.calls.flat()).join(' ')
    expect(logged).not.toContain('SECRET WORDS')
    expect(ROWS[0].transcriptStatus).toBe('FAILED')
  })
})

describe('failStaleTranscripts', () => {
  it('fails claims older than 6 hours, leaving fresh claims and waiting jobs alone', async () => {
    const now = new Date('2026-12-15T12:00:00Z')
    ROWS.push(
      row({ id: 'old', transcriptError: 'running:x', updatedAt: new Date('2026-12-15T05:59:00Z') }),
      row({ id: 'new', transcriptError: 'running:y', updatedAt: new Date('2026-12-15T06:01:00Z') }),
      row({ id: 'wait', transcriptError: null, updatedAt: new Date('2026-12-14T00:00:00Z') }),
    )
    expect(await failStaleTranscripts(now)).toBe(1)
    expect(ROWS.map((r) => [r.id, r.transcriptStatus, r.transcriptError])).toEqual([
      ['old', 'FAILED', TRANSCRIBE_FAILED],
      ['new', 'QUEUED', 'running:y'],
      ['wait', 'QUEUED', null],
    ])
  })

  it('a stale-failed claim can no longer finish the row', async () => {
    ROWS.push(row())
    const { deps } = fakes(1)
    deps.transcribeFile.mockImplementationOnce(async () => {
      // The sweep runs while the job is still transcribing (it took over 6 hours).
      await failStaleTranscripts(new Date(Date.now() + 7 * 3600_000))
      return 'late'
    })
    await runTranscribeJob({ agencyId: 'A', fileId: 'f1' }, deps)
    expect(ROWS[0]).toMatchObject({ transcriptStatus: 'FAILED', transcriptError: TRANSCRIBE_FAILED, transcriptDriveFileId: null })
  })
})
