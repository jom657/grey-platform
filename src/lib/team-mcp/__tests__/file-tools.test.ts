/**
 * @jest-environment node
 */
jest.mock('@/lib/prisma', () => ({
  __esModule: true,
  default: { agency: { findUnique: async (q: { where: { id: string } }) => AGENCIES[q.where.id] ?? null } },
}))
const AGENCIES: Record<string, { id: string; name: string }> = { A: { id: 'A', name: 'Agency A' }, B: { id: 'B', name: 'Agency B' } }
const CLIENTS = [
  { id: 'cA1', agencyId: 'A' },
  { id: 'cA2', agencyId: 'A' },
  { id: 'cB1', agencyId: 'B' },
]
jest.mock('@/lib/tenant/db', () => ({
  tenantDb: (agencyId: string) => ({
    clientAccount: {
      findFirst: async (args: { where: { id: string } }) => {
        const c = CLIENTS.find((r) => r.agencyId === agencyId && r.id === args.where.id)
        return c ? { id: c.id } : null
      },
    },
  }),
}))

type FileRow = { id: string; agencyId: string; clientAccountId: string; name: string; mimeType: string; sizeBytes: number; driveFileId: string; driveUrl: string; transcriptStatus: string; transcriptDriveFileId: string | null; transcriptError: string | null }
const FILES: FileRow[] = []
const uploadFolderFor = jest.fn()
const createPendingFile = jest.fn()
const listClientFiles = jest.fn()
const recordStoredNote = jest.fn()
jest.mock('../files', () => {
  const actual = jest.requireActual('../files')
  return {
    ...actual,
    uploadFolderFor: (...a: unknown[]) => uploadFolderFor(...a),
    createPendingFile: (...a: unknown[]) => createPendingFile(...a),
    listClientFiles: (...a: unknown[]) => listClientFiles(...a),
    recordStoredNote: (...a: unknown[]) => recordStoredNote(...a),
    getStoredClientFile: async (agencyId: string, clientAccountId: string, fileId: string) =>
      FILES.find((f) => f.agencyId === agencyId && f.clientAccountId === clientAccountId && f.id === fileId) ?? null,
  }
})
jest.mock('@/lib/platform/client-drive', () => ({ DriveAccountError: class extends Error {} }))
const clientDriveRootFor = jest.fn()
const readClientDriveFile = jest.fn()
jest.mock('@/lib/platform/client-drive-read', () => ({
  clientDriveRootFor: (...a: unknown[]) => clientDriveRootFor(...a),
  readClientDriveFile: (...a: unknown[]) => readClientDriveFile(...a),
  DRIVE_READ_MAX_BYTES: 25 * 1024 * 1024,
}))
const uploadReplace = jest.fn()
jest.mock('@/lib/blog/video/drive', () => ({ ensureFolder: jest.fn(), uploadReplace: (...a: unknown[]) => uploadReplace(...a) }))
const queueTranscript = jest.fn()
jest.mock('../transcribe-queue', () => ({ queueTranscript: (...a: unknown[]) => queueTranscript(...a) }))

import { registerTeamFileTools } from '../file-tools'
import { TEAM_AGENCY_REFUSAL, TEAM_CLIENT_REFUSAL, type TeamContext } from '../context'
import { UPLOAD_MAX_BYTES, UPLOAD_OUT, UPLOAD_REFUSAL_TEXT } from '../files'
import { verifyUploadToken } from '../upload-token'

type Handler = (args: Record<string, unknown>) => Promise<{ content: { text: string }[]; isError?: boolean }>
function setup(ctx: TeamContext) {
  const tools = new Map<string, Handler>()
  registerTeamFileTools({ tool: (name: string, _d: string, _s: unknown, h: Handler) => void tools.set(name, h) } as never, ctx, { baseUrl: 'https://app.test' })
  return { call: (name: string, args: Record<string, unknown> = {}) => tools.get(name)!(args), tools }
}
const text = (r: { content: { text: string }[] }) => r.content[0].text.replace(/^Error: /, '')
const json = (r: { content: { text: string }[] }) => JSON.parse(r.content[0].text)
const onlyA: TeamContext = { key: { id: 'k1', name: 'A only', agencyIds: ['A'] } }
const all: TeamContext = { key: { id: 'k2', name: 'All', agencyIds: [] } }

const upload = (over: Record<string, unknown> = {}) => ({
  agencyId: 'A', clientId: 'cA1', fileName: 'call.mp3', mimeType: 'audio/mpeg', sizeBytes: 1000, kind: 'recording', ...over,
})
const file = (over: Partial<FileRow>): FileRow => ({
  id: 'f1', agencyId: 'A', clientAccountId: 'cA1', name: 'call.mp3', mimeType: 'audio/mpeg', sizeBytes: 1000, driveFileId: 'd1',
  driveUrl: 'https://drive.google.com/file/d/d1/view', transcriptStatus: 'DONE', transcriptDriveFileId: 't1', transcriptError: null, ...over,
})

const OLD_SECRET = process.env.AUTH_SECRET
beforeEach(() => {
  jest.clearAllMocks()
  FILES.length = 0
  process.env.AUTH_SECRET = 'test-secret'
  uploadFolderFor.mockResolvedValue({ folderId: 'up1' })
  createPendingFile.mockResolvedValue({ id: 'new1' })
  clientDriveRootFor.mockResolvedValue('root1')
  uploadReplace.mockResolvedValue({ id: 'd9', url: 'https://drive.google.com/file/d/d9/view' })
  recordStoredNote.mockResolvedValue({ id: 'note1' })
  queueTranscript.mockResolvedValue({ ok: true })
})
afterAll(() => {
  if (OLD_SECRET === undefined) delete process.env.AUTH_SECRET
  else process.env.AUTH_SECRET = OLD_SECRET
})

describe('registration', () => {
  it('registers the five file tools', () => {
    expect([...setup(onlyA).tools.keys()].sort()).toEqual(
      ['list_client_files', 'read_client_file', 'request_file_upload', 'retry_transcript', 'save_client_note'],
    )
  })
})

describe('request_file_upload', () => {
  it.each([
    [{ fileName: '../x.mp3' }],
    [{ fileName: '.hidden' }],
    [{ mimeType: 'application/x-msdownload' }],
    [{ sizeBytes: 0 }],
    [{ sizeBytes: UPLOAD_MAX_BYTES + 1 }],
    [{ kind: 'recording', mimeType: 'application/pdf', fileName: 'a.pdf' }],
  ])('refuses %j and creates no row', async (over) => {
    const r = await setup(onlyA).call('request_file_upload', upload(over))
    expect(r.isError).toBe(true)
    expect(createPendingFile).not.toHaveBeenCalled()
    expect(uploadFolderFor).not.toHaveBeenCalled()
  })

  it("refuses agency B's client with the shared text and creates no row", async () => {
    const r = await setup(all).call('request_file_upload', upload({ agencyId: 'A', clientId: 'cB1' }))
    expect(text(r)).toBe(TEAM_CLIENT_REFUSAL)
    const r2 = await setup(onlyA).call('request_file_upload', upload({ agencyId: 'B', clientId: 'cB1' }))
    expect(text(r2)).toBe(TEAM_AGENCY_REFUSAL)
    expect(createPendingFile).not.toHaveBeenCalled()
  })

  it.each(['drive_off', 'no_folder', 'drive_broken'] as const)('passes the %s refusal text and creates no row', async (refusal) => {
    uploadFolderFor.mockResolvedValue({ refusal })
    const r = await setup(onlyA).call('request_file_upload', upload())
    expect(r.isError).toBe(true)
    expect(text(r)).toBe(UPLOAD_REFUSAL_TEXT[refusal])
    expect(createPendingFile).not.toHaveBeenCalled()
  })

  it('refuses when uploads are not set up (no AUTH_SECRET)', async () => {
    delete process.env.AUTH_SECRET
    const r = await setup(onlyA).call('request_file_upload', upload())
    expect(text(r)).toBe("File uploads aren't set up on this server.")
    expect(createPendingFile).not.toHaveBeenCalled()
  })

  it('creates a PENDING row and returns a signed one-time link on the base URL', async () => {
    const before = Date.now()
    const r = await setup(onlyA).call('request_file_upload', upload())
    expect(r.isError).toBeFalsy()
    expect(createPendingFile).toHaveBeenCalledWith('A', {
      clientAccountId: 'cA1', name: 'call.mp3', mimeType: 'audio/mpeg', sizeBytes: 1000, kind: 'RECORDING', keyId: 'k1',
    })
    const out = json(r)
    expect(out.fileId).toBe('new1')
    expect(out.method).toBe('PUT')
    expect(out.uploadUrl).toMatch(/^https:\/\/app\.test\/api\/team-mcp\/upload\/[^/]+$/)
    const token = verifyUploadToken(out.uploadUrl.split('/').pop())
    expect(token).toMatchObject({ fileId: 'new1', agencyId: 'A', clientAccountId: 'cA1' })
    const exp = Date.parse(out.expiresAt)
    expect(exp).toBeGreaterThanOrEqual(before + 15 * 60_000 - 1000)
    expect(exp).toBeLessThanOrEqual(Date.now() + 15 * 60_000 + 1000)
    expect(out.how).toBe(`curl -T <file> -H 'Content-Type: audio/mpeg' '${out.uploadUrl}'`)
  })
})

describe('save_client_note', () => {
  it('refuses under safe mode before any Drive write or row', async () => {
    uploadFolderFor.mockResolvedValue({ refusal: 'drive_off' })
    const r = await setup(onlyA).call('save_client_note', { agencyId: 'A', clientId: 'cA1', title: 'Call notes', text: 'hello' })
    expect(text(r)).toBe(UPLOAD_REFUSAL_TEXT.drive_off)
    expect(uploadReplace).not.toHaveBeenCalled()
    expect(recordStoredNote).not.toHaveBeenCalled()
  })

  it('refuses empty and over-long text', async () => {
    const { call } = setup(onlyA)
    expect((await call('save_client_note', { agencyId: 'A', clientId: 'cA1', title: 'x', text: '' })).isError).toBe(true)
    const long = await call('save_client_note', { agencyId: 'A', clientId: 'cA1', title: 'x', text: 'z'.repeat(200_001) })
    expect(long.isError).toBe(true)
    expect(text(long)).not.toContain('zzzz')
    expect(uploadReplace).not.toHaveBeenCalled()
  })

  it("refuses another agency's client", async () => {
    const r = await setup(all).call('save_client_note', { agencyId: 'A', clientId: 'cB1', title: 'x', text: 'y' })
    expect(text(r)).toBe(TEAM_CLIENT_REFUSAL)
    expect(uploadFolderFor).not.toHaveBeenCalled()
  })

  it('writes a .txt into Uploads and records a STORED document with the UTF-8 byte size', async () => {
    const r = await setup(onlyA).call('save_client_note', { agencyId: 'A', clientId: 'cA1', title: 'Call notes: Monday', text: 'héllo' })
    expect(r.isError).toBeFalsy()
    expect(json(r)).toEqual({ fileId: 'note1' })
    const [folder, name, mime, buf, owner, opts] = uploadReplace.mock.calls[0]
    expect([folder, name, mime, owner, opts]).toEqual(['up1', 'Call-notes-Monday.txt', 'text/plain', { clientAccountId: 'cA1' }, UPLOAD_OUT])
    expect((buf as Buffer).toString('utf8')).toBe('héllo')
    expect(recordStoredNote).toHaveBeenCalledWith('A', {
      clientAccountId: 'cA1', name: 'Call-notes-Monday.txt', sizeBytes: 6, keyId: 'k1', driveFileId: 'd9', driveUrl: 'https://drive.google.com/file/d/d9/view',
    })
  })
})

describe('list_client_files', () => {
  it('returns the view without Drive links', async () => {
    listClientFiles.mockResolvedValue([
      { id: 'f1', name: 'call.mp3', kind: 'RECORDING', mimeType: 'audio/mpeg', sizeBytes: 10, createdAt: '2026-12-15T00:00:00.000Z', transcript: 'done', driveUrl: 'u', transcriptUrl: 't' },
    ])
    const r = await setup(onlyA).call('list_client_files', { agencyId: 'A', clientId: 'cA1' })
    expect(listClientFiles).toHaveBeenCalledWith('A', 'cA1')
    expect(json(r)).toEqual({
      files: [{ id: 'f1', name: 'call.mp3', kind: 'RECORDING', mimeType: 'audio/mpeg', sizeBytes: 10, createdAt: '2026-12-15T00:00:00.000Z', transcript: 'done' }],
    })
  })
  it("refuses another agency's client", async () => {
    const r = await setup(all).call('list_client_files', { agencyId: 'B', clientId: 'cA1' })
    expect(text(r)).toBe(TEAM_CLIENT_REFUSAL)
    expect(listClientFiles).not.toHaveBeenCalled()
  })
})

describe('read_client_file', () => {
  it("is Not found for A's file under another of A's clients", async () => {
    FILES.push(file({}))
    const r = await setup(onlyA).call('read_client_file', { agencyId: 'A', clientId: 'cA2', fileId: 'f1' })
    expect(r.isError).toBe(true)
    expect(text(r)).toBe('Not found.')
    expect(readClientDriveFile).not.toHaveBeenCalled()
  })

  it('pages a 120,000-character transcript at 50,000', async () => {
    FILES.push(file({}))
    readClientDriveFile.mockResolvedValue({ name: 'call.mp3.transcript.txt', mimeType: 'text/plain', text: 'a'.repeat(120_000), bytes: null })
    const { call } = setup(onlyA)
    const first = json(await call('read_client_file', { agencyId: 'A', clientId: 'cA1', fileId: 'f1' }))
    expect(readClientDriveFile).toHaveBeenCalledWith('A', 'root1', 't1', { sheetFormat: 'csv' })
    expect(first.text).toHaveLength(50_000)
    expect(first.nextOffset).toBe(50_000)
    const last = json(await call('read_client_file', { agencyId: 'A', clientId: 'cA1', fileId: 'f1', offset: 100_000 }))
    expect(last.text).toHaveLength(20_000)
    expect(last.nextOffset).toBeNull()
  })

  it('reports transcribing and failed states', async () => {
    FILES.push(file({ id: 'q', transcriptStatus: 'QUEUED', transcriptDriveFileId: null }))
    FILES.push(file({ id: 'x', transcriptStatus: 'FAILED', transcriptDriveFileId: null, transcriptError: 'This recording is too long to transcribe.' }))
    const { call } = setup(onlyA)
    expect(json(await call('read_client_file', { agencyId: 'A', clientId: 'cA1', fileId: 'q' }))).toEqual({ state: 'transcribing' })
    expect(json(await call('read_client_file', { agencyId: 'A', clientId: 'cA1', fileId: 'x' }))).toEqual({ state: 'failed', reason: 'This recording is too long to transcribe.' })
    expect(readClientDriveFile).not.toHaveBeenCalled()
  })

  it('reads a text file inline from its Drive file', async () => {
    FILES.push(file({ id: 'n', name: 'notes.txt', mimeType: 'text/plain', transcriptStatus: 'NONE', transcriptDriveFileId: null }))
    readClientDriveFile.mockResolvedValue({ name: 'notes.txt', mimeType: 'text/plain', text: 'hello', bytes: null })
    const out = json(await setup(onlyA).call('read_client_file', { agencyId: 'A', clientId: 'cA1', fileId: 'n' }))
    expect(readClientDriveFile).toHaveBeenCalledWith('A', 'root1', 'd1', { sheetFormat: 'csv' })
    expect(out).toMatchObject({ name: 'notes.txt', text: 'hello', nextOffset: null })
  })

  it('returns metadata for other types', async () => {
    FILES.push(file({ id: 'p', name: 'a.pdf', mimeType: 'application/pdf', transcriptStatus: 'NONE', transcriptDriveFileId: null }))
    const out = json(await setup(onlyA).call('read_client_file', { agencyId: 'A', clientId: 'cA1', fileId: 'p' }))
    expect(out).toEqual({ name: 'a.pdf', mimeType: 'application/pdf', sizeBytes: 1000, driveUrl: 'https://drive.google.com/file/d/d1/view' })
  })

  it('hides a Drive failure behind a plain text', async () => {
    FILES.push(file({}))
    readClientDriveFile.mockRejectedValue(new Error('Google says: quota secret'))
    const r = await setup(onlyA).call('read_client_file', { agencyId: 'A', clientId: 'cA1', fileId: 'f1' })
    expect(r.isError).toBe(true)
    expect(text(r)).toBe("That file couldn't be read right now.")
  })
})

describe('retry_transcript', () => {
  it('queues a failed recording', async () => {
    FILES.push(file({ transcriptStatus: 'FAILED', transcriptDriveFileId: null }))
    const r = await setup(onlyA).call('retry_transcript', { agencyId: 'A', clientId: 'cA1', fileId: 'f1' })
    expect(json(r)).toEqual({ state: 'queued' })
    expect(queueTranscript).toHaveBeenCalledWith('A', 'f1')
  })
  it("passes the queue's public failure text", async () => {
    FILES.push(file({ transcriptStatus: 'FAILED', transcriptDriveFileId: null }))
    queueTranscript.mockResolvedValue({ ok: false, error: "Transcription couldn't be queued. Try again." })
    const r = await setup(onlyA).call('retry_transcript', { agencyId: 'A', clientId: 'cA1', fileId: 'f1' })
    expect(text(r)).toBe("Transcription couldn't be queued. Try again.")
  })
  it('refuses a transcript that did not fail, a non-recording and a missing file', async () => {
    FILES.push(file({ id: 'done' }))
    FILES.push(file({ id: 'pdf', mimeType: 'application/pdf', transcriptStatus: 'FAILED' }))
    const { call } = setup(onlyA)
    for (const fileId of ['done', 'pdf', 'nope']) {
      expect((await call('retry_transcript', { agencyId: 'A', clientId: 'cA1', fileId })).isError).toBe(true)
    }
    expect(text(await call('retry_transcript', { agencyId: 'A', clientId: 'cA1', fileId: 'nope' }))).toBe('Not found.')
    expect(queueTranscript).not.toHaveBeenCalled()
  })
})
