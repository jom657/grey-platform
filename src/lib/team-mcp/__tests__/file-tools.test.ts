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
// ClientFile rows for the tests that run the real recordStoredNote.
type StoreRow = { id: string; agencyId: string; clientAccountId: string; name: string; kind: string; mimeType: string; status: string; driveFileId: string | null; sizeBytes: bigint; uploadedByKeyId: string }
const STORE: StoreRow[] = []
const storeMatch = (r: StoreRow, where: Record<string, unknown>) => Object.entries(where).every(([k, v]) => r[k as keyof StoreRow] === v)
jest.mock('@/lib/tenant/db', () => ({
  tenantDb: (agencyId: string) => ({
    clientFile: {
      findFirst: async ({ where }: { where: Record<string, unknown> }) => STORE.find((r) => r.agencyId === agencyId && storeMatch(r, where)) ?? null,
      updateMany: async ({ where, data }: { where: Record<string, unknown>; data: Partial<StoreRow> }) => {
        const hit = STORE.filter((r) => r.agencyId === agencyId && storeMatch(r, where))
        for (const r of hit) Object.assign(r, data)
        return { count: hit.length }
      },
      create: async ({ data }: { data: Omit<StoreRow, 'id' | 'agencyId'> }) => {
        const row = { id: `row${STORE.length + 1}`, agencyId, ...data } as StoreRow
        STORE.push(row)
        return { id: row.id }
      },
    },
    clientAccount: {
      findFirst: async (args: { where: { id: string } }) => {
        const c = CLIENTS.find((r) => r.agencyId === agencyId && r.id === args.where.id)
        return c ? { id: c.id } : null
      },
    },
  }),
}))

type FileRow = { id: string; agencyId: string; clientAccountId: string; name: string; mimeType: string; sizeBytes: number; driveFileId: string; driveUrl: string; transcriptStatus: string; transcriptDriveFileId: string | null; transcriptError: string | null; updatedAt: Date }
const FILES: FileRow[] = []
const uploadFolderFor = jest.fn()
const notesFolderFor = jest.fn()
const createPendingFile = jest.fn()
const listClientFiles = jest.fn()
const recordStoredNote = jest.fn()
jest.mock('../files', () => {
  const actual = jest.requireActual('../files')
  return {
    ...actual,
    uploadFolderFor: (...a: unknown[]) => uploadFolderFor(...a),
    notesFolderFor: (...a: unknown[]) => notesFolderFor(...a),
    createPendingFile: (...a: unknown[]) => createPendingFile(...a),
    listClientFiles: (...a: unknown[]) => listClientFiles(...a),
    recordStoredNote: (...a: unknown[]) => recordStoredNote(...a),
    getStoredClientFile: async (agencyId: string, clientAccountId: string, fileId: string) =>
      FILES.find((f) => f.agencyId === agencyId && f.clientAccountId === clientAccountId && f.id === fileId) ?? null,
  }
})
jest.mock('@/lib/platform/client-drive', () => ({ DriveAccountError: class extends Error {} }))
// Safe mode for the "reads still work" tests; uploadFolderFor is mocked, so the gate is only reached
// through a real helper that checks it.
const outboundAllowed = jest.fn()
jest.mock('@/lib/platform/outbound', () => ({ outboundAllowed: (...a: unknown[]) => outboundAllowed(...a) }))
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

import { noteFileName, registerTeamFileTools } from '../file-tools'
import { isToolFileName } from '@/lib/agency-agents/mcp/tool-kit'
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
const onlyA: TeamContext = { key: { id: 'k1', name: 'A only', agencyIds: ['A'], createdById: 'u1' } }
const all: TeamContext = { key: { id: 'k2', name: 'All', agencyIds: [], createdById: 'u1' } }

const upload = (over: Record<string, unknown> = {}) => ({
  agencyId: 'A', clientId: 'cA1', fileName: 'call.mp3', mimeType: 'audio/mpeg', sizeBytes: 1000, kind: 'recording', ...over,
})
const file = (over: Partial<FileRow>): FileRow => ({
  id: 'f1', agencyId: 'A', clientAccountId: 'cA1', name: 'call.mp3', mimeType: 'audio/mpeg', sizeBytes: 1000, driveFileId: 'd1',
  driveUrl: 'https://drive.google.com/file/d/d1/view', transcriptStatus: 'DONE', transcriptDriveFileId: 't1', transcriptError: null,
  updatedAt: new Date(), ...over,
})

const OLD_SECRET = process.env.AUTH_SECRET
beforeEach(() => {
  jest.clearAllMocks()
  FILES.length = 0
  STORE.length = 0
  process.env.AUTH_SECRET = 'test-secret'
  outboundAllowed.mockReturnValue(true)
  uploadFolderFor.mockResolvedValue({ folderId: 'up1' })
  notesFolderFor.mockResolvedValue({ folderId: 'notes1' })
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
    // The host closes a request whose body isn't in within 5 minutes: the result says so.
    expect(out.note).toBe('The upload must finish within 5 minutes of starting (a 500 MB file needs about 14 Mbps).')
  })

  it('the description says the upload must finish within 5 minutes', () => {
    const descriptions = new Map<string, string>()
    registerTeamFileTools({ tool: (name: string, d: string) => void descriptions.set(name, d) } as never, onlyA, { baseUrl: 'https://app.test' })
    expect(descriptions.get('request_file_upload')).toContain('must finish within 5 minutes')
  })

  it.each(['document', 'other', 'image'])('an audio or video file passed as kind %s is stored as a RECORDING', async (kind) => {
    for (const mimeType of ['audio/mpeg', 'video/mp4']) {
      await setup(onlyA).call('request_file_upload', upload({ kind, mimeType, fileName: 'clip.bin' }))
    }
    expect(createPendingFile.mock.calls.map((c) => c[1].kind)).toEqual(['RECORDING', 'RECORDING'])
  })

  it('a document stays the kind it was passed', async () => {
    await setup(onlyA).call('request_file_upload', upload({ kind: 'document', mimeType: 'application/pdf', fileName: 'a.pdf' }))
    expect(createPendingFile.mock.calls[0][1].kind).toBe('DOCUMENT')
  })
})

describe('save_client_note', () => {
  it('refuses under safe mode before any Drive write or row', async () => {
    notesFolderFor.mockResolvedValue({ refusal: 'drive_off' })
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
    expect(notesFolderFor).not.toHaveBeenCalled()
  })

  it('writes a .txt into Uploads/Notes and records a STORED document with the UTF-8 byte size', async () => {
    const r = await setup(onlyA).call('save_client_note', { agencyId: 'A', clientId: 'cA1', title: 'Call notes: Monday', text: 'héllo' })
    expect(r.isError).toBeFalsy()
    expect(json(r)).toEqual({ fileId: 'note1' })
    const [folder, name, mime, buf, owner, opts] = uploadReplace.mock.calls[0]
    expect(notesFolderFor).toHaveBeenCalledWith('A', 'cA1')
    expect(uploadFolderFor).not.toHaveBeenCalled()
    expect([folder, name, mime, owner, opts]).toEqual(['notes1', 'Call-notes-Monday.txt', 'text/plain', { clientAccountId: 'cA1' }, UPLOAD_OUT])
    expect((buf as Buffer).toString('utf8')).toBe('héllo')
    expect(recordStoredNote).toHaveBeenCalledWith('A', {
      clientAccountId: 'cA1', name: 'Call-notes-Monday.txt', sizeBytes: 6, keyId: 'k1', driveFileId: 'd9', driveUrl: 'https://drive.google.com/file/d/d9/view',
    })
  })
})

describe('note file names', () => {
  it.each([
    ['call notes', 'call-notes.txt'],
    ['Notes...', 'Notes.txt'],
    ['Plan - ', 'Plan.txt'],
    ['a'.repeat(95) + '.-x', 'a'.repeat(95) + '.txt'],
  ])('%j -> %j', (title, name) => {
    expect(noteFileName(title)).toBe(name)
    expect(isToolFileName(name)).toBe(true)
  })
  it('is null for a title with no letters or numbers', () => {
    for (const t of ['...', '---', '!!', ' ', '._-']) expect(noteFileName(t)).toBeNull()
  })
  it('save_client_note refuses an unusable title before any Drive call', async () => {
    const r = await setup(onlyA).call('save_client_note', { agencyId: 'A', clientId: 'cA1', title: '!!!', text: 'x' })
    expect(text(r)).toBe('Give the note a title with letters or numbers.')
    expect(notesFolderFor).not.toHaveBeenCalled()
    expect(uploadReplace).not.toHaveBeenCalled()
  })
})

describe('notes never overwrite uploads', () => {
  // A fake Drive: replace-by-name inside one folder, like uploadReplace.
  type DriveFile = { id: string; folder: string; name: string; content: string }
  let drive: DriveFile[]
  beforeEach(() => {
    const actual = jest.requireActual('../files')
    recordStoredNote.mockImplementation(actual.recordStoredNote)
    drive = [{ id: 'dUp', folder: 'up1', name: 'call-notes.txt', content: 'uploaded by link' }]
    STORE.push({ id: 'up', agencyId: 'A', clientAccountId: 'cA1', name: 'call-notes.txt', kind: 'DOCUMENT', mimeType: 'text/plain', status: 'STORED', driveFileId: 'dUp', sizeBytes: BigInt(16), uploadedByKeyId: 'kOther' })
    uploadReplace.mockImplementation(async (folder: string, name: string, _m: string, buf: Buffer) => {
      let f = drive.find((x) => x.folder === folder && x.name === name)
      if (f) f.content = buf.toString('utf8')
      else drive.push((f = { id: `d${drive.length + 1}`, folder, name, content: buf.toString('utf8') }))
      return { id: f.id, url: `https://drive.google.com/file/d/${f.id}/view` }
    })
  })

  it('leaves a link-uploaded call-notes.txt and its row alone', async () => {
    const r = await setup(onlyA).call('save_client_note', { agencyId: 'A', clientId: 'cA1', title: 'call notes', text: 'my note' })
    expect(r.isError).toBeFalsy()
    expect(drive.find((f) => f.id === 'dUp')).toEqual({ id: 'dUp', folder: 'up1', name: 'call-notes.txt', content: 'uploaded by link' })
    expect(STORE.find((x) => x.id === 'up')).toMatchObject({ sizeBytes: BigInt(16), uploadedByKeyId: 'kOther', driveFileId: 'dUp' })
    expect(drive.find((f) => f.folder === 'notes1')).toMatchObject({ name: 'call-notes.txt', content: 'my note' })
    expect(json(r).fileId).not.toBe('up')
  })

  it('saving the same title twice leaves one note row with the new size', async () => {
    const { call } = setup(onlyA)
    const first = json(await call('save_client_note', { agencyId: 'A', clientId: 'cA1', title: 'call notes', text: 'short' }))
    const second = json(await call('save_client_note', { agencyId: 'A', clientId: 'cA1', title: 'call notes', text: 'a longer note' }))
    expect(second.fileId).toBe(first.fileId)
    const notes = STORE.filter((x) => x.id !== 'up')
    expect(notes).toHaveLength(1)
    expect(notes[0].sizeBytes).toBe(BigInt(13))
    expect(drive.filter((f) => f.folder === 'notes1')).toHaveLength(1)
  })
})

describe('safe mode', () => {
  it('reads still work while uploads and notes refuse', async () => {
    outboundAllowed.mockReturnValue(false)
    const actual = jest.requireActual('../files')
    // The real folder helpers, so the refusal comes from the gate itself.
    uploadFolderFor.mockImplementation(actual.uploadFolderFor)
    notesFolderFor.mockImplementation(actual.notesFolderFor)
    listClientFiles.mockResolvedValue([])
    FILES.push(file({ id: 'p', name: 'a.pdf', mimeType: 'application/pdf', transcriptStatus: 'NONE', transcriptDriveFileId: null }))
    FILES.push(file({}))
    readClientDriveFile.mockResolvedValue({ name: 't', mimeType: 'text/plain', text: 'hello', bytes: null })
    const { call } = setup(onlyA)
    expect((await call('list_client_files', { agencyId: 'A', clientId: 'cA1' })).isError).toBeFalsy()
    expect((await call('read_client_file', { agencyId: 'A', clientId: 'cA1', fileId: 'p' })).isError).toBeFalsy()
    const read = await call('read_client_file', { agencyId: 'A', clientId: 'cA1', fileId: 'f1' })
    expect(json(read).text).toBe('hello')
    expect(outboundAllowed).not.toHaveBeenCalled()
    const up = await call('request_file_upload', upload())
    const note = await call('save_client_note', { agencyId: 'A', clientId: 'cA1', title: 'x', text: 'y' })
    expect(text(up)).toBe(UPLOAD_REFUSAL_TEXT.drive_off)
    expect(text(note)).toBe(UPLOAD_REFUSAL_TEXT.drive_off)
    expect(createPendingFile).not.toHaveBeenCalled()
    expect(uploadReplace).not.toHaveBeenCalled()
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

  it('reports not_started for a recording whose transcript was never queued', async () => {
    FILES.push(file({ id: 'n0', transcriptStatus: 'NONE', transcriptDriveFileId: null }))
    expect(json(await setup(onlyA).call('read_client_file', { agencyId: 'A', clientId: 'cA1', fileId: 'n0' }))).toEqual({ state: 'not_started' })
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
  it('queues a recording that never started, and a lost unclaimed job over an hour old', async () => {
    FILES.push(file({ id: 'none', transcriptStatus: 'NONE', transcriptDriveFileId: null }))
    FILES.push(file({ id: 'lost', transcriptStatus: 'QUEUED', transcriptDriveFileId: null, updatedAt: new Date(Date.now() - 61 * 60_000) }))
    const { call } = setup(onlyA)
    for (const fileId of ['none', 'lost']) {
      expect(json(await call('retry_transcript', { agencyId: 'A', clientId: 'cA1', fileId }))).toEqual({ state: 'queued' })
    }
    expect(queueTranscript.mock.calls).toEqual([['A', 'none'], ['A', 'lost']])
  })

  it('queues a claimed row whose claim is over 6 hours old (its job died mid-run)', async () => {
    FILES.push(file({ id: 'stuck', transcriptStatus: 'QUEUED', transcriptDriveFileId: null, transcriptError: 'running:abc', updatedAt: new Date(Date.now() - 6 * 60 * 60_000 - 60_000) }))
    const r = await setup(onlyA).call('retry_transcript', { agencyId: 'A', clientId: 'cA1', fileId: 'stuck' })
    expect(json(r)).toEqual({ state: 'queued' })
    expect(queueTranscript).toHaveBeenCalledWith('A', 'stuck')
  })

  it('the refusal states the real rule', async () => {
    FILES.push(file({ id: 'done' }))
    const r = await setup(onlyA).call('retry_transcript', { agencyId: 'A', clientId: 'cA1', fileId: 'done' })
    expect(text(r)).toBe(
      'Only a recording whose transcript failed, never started, has waited in the queue for over an hour, or has been transcribing for over 6 hours can be retried.',
    )
  })

  it('refuses a done transcript, a recent or claimed queued one, a non-recording and a missing file', async () => {
    FILES.push(file({ id: 'done' }))
    FILES.push(file({ id: 'pdf', mimeType: 'application/pdf', transcriptStatus: 'FAILED' }))
    FILES.push(file({ id: 'fresh', transcriptStatus: 'QUEUED', transcriptDriveFileId: null, updatedAt: new Date(Date.now() - 30 * 60_000) }))
    FILES.push(file({ id: 'running', transcriptStatus: 'QUEUED', transcriptDriveFileId: null, transcriptError: 'running:abc', updatedAt: new Date(Date.now() - 3 * 60 * 60_000) }))
    const { call } = setup(onlyA)
    for (const fileId of ['done', 'pdf', 'fresh', 'running', 'nope']) {
      expect((await call('retry_transcript', { agencyId: 'A', clientId: 'cA1', fileId })).isError).toBe(true)
    }
    expect(text(await call('retry_transcript', { agencyId: 'A', clientId: 'cA1', fileId: 'nope' }))).toBe('Not found.')
    expect(queueTranscript).not.toHaveBeenCalled()
  })
})
