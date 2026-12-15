/**
 * @jest-environment node
 */
type Row = {
  id: string
  agencyId: string
  clientAccountId: string
  name: string
  mimeType: string
  sizeBytes: bigint
  kind: string
  status: string
  driveFileId: string | null
  driveUrl: string | null
  transcriptStatus: string
  transcriptDriveFileId: string | null
  transcriptError: string | null
  uploadedByKeyId: string
  createdAt: Date
}
const ROWS: Row[] = []
const tenantCalls: string[] = []
const matches = (r: Row, where: Record<string, unknown>) =>
  Object.entries(where).every(([k, v]) => {
    if (v && typeof v === 'object' && 'in' in (v as object)) return ((v as { in: unknown[] }).in).includes(r[k as keyof Row])
    return r[k as keyof Row] === v
  })

jest.mock('@/lib/tenant/db', () => ({
  tenantDb: (agencyId: string) => {
    tenantCalls.push(agencyId)
    const mine = () => ROWS.filter((r) => r.agencyId === agencyId)
    return {
      clientFile: {
        create: async ({ data }: { data: Partial<Row> }) => {
          const row: Row = {
            id: `f${ROWS.length + 1}`, agencyId, status: 'PENDING', transcriptStatus: 'NONE', createdAt: new Date(),
            driveFileId: null, driveUrl: null, transcriptDriveFileId: null, transcriptError: null, ...data,
          } as Row
          ROWS.push(row)
          return { id: row.id }
        },
        updateMany: async ({ where, data }: { where: Record<string, unknown>; data: Partial<Row> }) => {
          const hit = mine().filter((r) => matches(r, where))
          for (const r of hit) Object.assign(r, data)
          return { count: hit.length }
        },
        findFirst: async ({ where }: { where: Record<string, unknown> }) => mine().find((r) => matches(r, where)) ?? null,
        findMany: async ({ where, take }: { where: Record<string, unknown>; take: number }) =>
          mine().filter((r) => matches(r, where)).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()).slice(0, take),
      },
    }
  },
}))

const deleteMany = jest.fn()
const rawUpdateMany = jest.fn(async () => ({ count: 0 }))
jest.mock('@/lib/prisma', () => ({
  __esModule: true,
  default: { clientFile: { deleteMany: (...a: unknown[]) => deleteMany(...a), updateMany: (...a: unknown[]) => rawUpdateMany(...(a as [])) } },
}))

const outboundAllowed = jest.fn()
jest.mock('@/lib/platform/outbound', () => ({ outboundAllowed: (...a: unknown[]) => outboundAllowed(...a) }))
const clientDriveRootFor = jest.fn()
jest.mock('@/lib/platform/client-drive-read', () => ({ clientDriveRootFor: (...a: unknown[]) => clientDriveRootFor(...a) }))
const ensureFolder = jest.fn()
jest.mock('@/lib/blog/video/drive', () => ({ ensureFolder: (...a: unknown[]) => ensureFolder(...a) }))
class FakeDriveAccountError extends Error {
  constructor(message: string, readonly account: string | null) {
    super(message)
  }
}
jest.mock('@/lib/platform/client-drive', () => ({ DriveAccountError: FakeDriveAccountError }))

import {
  ALLOWED_UPLOAD_TYPES, NOTES_FOLDER, UPLOAD_OUT, claimUpload, createPendingFile, finishUpload, kindIsRecording, listClientFiles,
  notesFolderFor, recordStoredNote, sweepStaleUploads, uploadFolderFor,
} from '../files'

const pending = (agencyId = 'A') =>
  createPendingFile(agencyId, { clientAccountId: 'cA1', name: 'call.mp3', mimeType: 'audio/mpeg', sizeBytes: 10, kind: 'RECORDING', keyId: 'k1' })

beforeEach(() => {
  ROWS.length = 0
  tenantCalls.length = 0
  jest.clearAllMocks()
  outboundAllowed.mockReturnValue(true)
  clientDriveRootFor.mockResolvedValue('root1')
  ensureFolder.mockResolvedValue('uploads1')
})

describe('types', () => {
  it('allows the listed types only', () => {
    const ok = (m: string) => ALLOWED_UPLOAD_TYPES.some((r) => r.test(m))
    for (const m of ['audio/mpeg', 'video/mp4', 'image/png', 'image/jpeg', 'application/pdf', 'text/plain', 'text/csv', 'text/markdown',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document']) expect(ok(m)).toBe(true)
    for (const m of ['application/x-msdownload', 'image/svg+xml', 'text/html', 'application/zip', 'audio/', 'xaudio/mpeg']) expect(ok(m)).toBe(false)
  })
  it('kindIsRecording is audio or video', () => {
    expect(kindIsRecording('audio/mpeg')).toBe(true)
    expect(kindIsRecording('video/mp4')).toBe(true)
    expect(kindIsRecording('application/pdf')).toBe(false)
  })
})

describe('claimUpload', () => {
  it('wins once; the second call is null', async () => {
    const { id } = await pending()
    const first = await claimUpload('A', id)
    expect(first).toMatchObject({ id, status: 'UPLOADING', clientAccountId: 'cA1' })
    expect(await claimUpload('A', id)).toBeNull()
  })
  it("never claims another agency's row", async () => {
    const { id } = await pending('A')
    expect(await claimUpload('B', id)).toBeNull()
    expect(ROWS[0].status).toBe('PENDING')
  })
})

describe('finishUpload', () => {
  it('stores an UPLOADING row, and only an UPLOADING row', async () => {
    const { id } = await pending()
    await finishUpload('A', id, { driveFileId: 'd1', driveUrl: 'https://drive.google.com/file/d/d1/view' })
    expect(ROWS[0].status).toBe('PENDING')
    await claimUpload('A', id)
    await finishUpload('A', id, { driveFileId: 'd1', driveUrl: 'https://drive.google.com/file/d/d1/view' })
    expect(ROWS[0]).toMatchObject({ status: 'STORED', driveFileId: 'd1' })
  })
  it('marks a failure FAILED', async () => {
    const { id } = await pending()
    await claimUpload('A', id)
    await finishUpload('A', id, { failed: true })
    expect(ROWS[0].status).toBe('FAILED')
  })
})

describe('uploadFolderFor', () => {
  it('is drive_off when outbound refuses, and calls no Drive helper', async () => {
    outboundAllowed.mockReturnValue(false)
    expect(await uploadFolderFor('A', 'cA1')).toEqual({ refusal: 'drive_off' })
    expect(clientDriveRootFor).not.toHaveBeenCalled()
    expect(ensureFolder).not.toHaveBeenCalled()
    expect(outboundAllowed).toHaveBeenCalledWith('drive', expect.any(String), UPLOAD_OUT)
  })
  it('is no_folder when the client has no Drive root', async () => {
    clientDriveRootFor.mockResolvedValue(null)
    expect(await uploadFolderFor('A', 'cA1')).toEqual({ refusal: 'no_folder' })
    expect(ensureFolder).not.toHaveBeenCalled()
  })
  it('is drive_broken when the agency login is broken, and never retries', async () => {
    ensureFolder.mockRejectedValue(new FakeDriveAccountError('broken', 'agency'))
    expect(await uploadFolderFor('A', 'cA1')).toEqual({ refusal: 'drive_broken' })
    expect(ensureFolder).toHaveBeenCalledTimes(1)
  })
  it('makes Uploads under the root with the agent-upload reason', async () => {
    expect(await uploadFolderFor('A', 'cA1')).toEqual({ folderId: 'uploads1' })
    expect(clientDriveRootFor).toHaveBeenCalledWith('A', 'cA1')
    expect(ensureFolder).toHaveBeenCalledWith('root1', 'Uploads', { clientAccountId: 'cA1' }, false, UPLOAD_OUT)
  })
  it('lets an unexpected Drive error throw', async () => {
    ensureFolder.mockRejectedValue(new Error('boom'))
    await expect(uploadFolderFor('A', 'cA1')).rejects.toThrow('boom')
  })
})

describe('notesFolderFor', () => {
  it('makes Notes inside the Uploads folder with the agent-upload reason', async () => {
    ensureFolder.mockImplementation(async (_parent: string, name: string) => (name === 'Uploads' ? 'uploads1' : 'notes1'))
    expect(await notesFolderFor('A', 'cA1')).toEqual({ folderId: 'notes1' })
    expect(NOTES_FOLDER).toBe('Notes')
    expect(ensureFolder).toHaveBeenNthCalledWith(1, 'root1', 'Uploads', { clientAccountId: 'cA1' }, false, UPLOAD_OUT)
    expect(ensureFolder).toHaveBeenNthCalledWith(2, 'uploads1', 'Notes', { clientAccountId: 'cA1' }, false, UPLOAD_OUT)
  })
  it('passes the Uploads refusal on and makes no Notes folder', async () => {
    outboundAllowed.mockReturnValue(false)
    expect(await notesFolderFor('A', 'cA1')).toEqual({ refusal: 'drive_off' })
    expect(ensureFolder).not.toHaveBeenCalled()
  })
  it('is drive_broken when the Notes folder hits a broken agency login', async () => {
    ensureFolder.mockResolvedValueOnce('uploads1').mockRejectedValueOnce(new FakeDriveAccountError('broken', 'agency'))
    expect(await notesFolderFor('A', 'cA1')).toEqual({ refusal: 'drive_broken' })
  })
})

describe('recordStoredNote', () => {
  const note = (sizeBytes: number, driveFileId = 'dNote') =>
    recordStoredNote('A', { clientAccountId: 'cA1', name: 'call-notes.txt', sizeBytes, keyId: 'k1', driveFileId, driveUrl: `https://drive.google.com/file/d/${driveFileId}/view` })

  it('updates the same note row when the same Drive file is saved again', async () => {
    const a = await note(5)
    const b = await note(13)
    expect(b.id).toBe(a.id)
    expect(ROWS).toHaveLength(1)
    expect(ROWS[0]).toMatchObject({ kind: 'DOCUMENT', mimeType: 'text/plain', status: 'STORED', sizeBytes: BigInt(13) })
  })

  it('never updates a row that is not a note, even with the same Drive file', async () => {
    ROWS.push({
      id: 'rec', agencyId: 'A', clientAccountId: 'cA1', name: 'call.mp3', mimeType: 'audio/mpeg', sizeBytes: BigInt(999), kind: 'RECORDING',
      status: 'STORED', driveFileId: 'dSame', driveUrl: null, transcriptStatus: 'NONE', transcriptDriveFileId: null, transcriptError: null,
      uploadedByKeyId: 'kOther', createdAt: new Date(),
    })
    const r = await note(5, 'dSame')
    expect(r.id).not.toBe('rec')
    expect(ROWS.find((x) => x.id === 'rec')).toMatchObject({ sizeBytes: BigInt(999), uploadedByKeyId: 'kOther', name: 'call.mp3' })
    expect(ROWS).toHaveLength(2)
  })

  it("never updates another client's row", async () => {
    ROWS.push({
      id: 'other', agencyId: 'A', clientAccountId: 'cA2', name: 'call-notes.txt', mimeType: 'text/plain', sizeBytes: BigInt(1), kind: 'DOCUMENT',
      status: 'STORED', driveFileId: 'dNote', driveUrl: null, transcriptStatus: 'NONE', transcriptDriveFileId: null, transcriptError: null,
      uploadedByKeyId: 'kOther', createdAt: new Date(),
    })
    const r = await note(5)
    expect(r.id).not.toBe('other')
    expect(ROWS.find((x) => x.id === 'other')!.sizeBytes).toBe(BigInt(1))
  })
})

describe('listClientFiles', () => {
  it('lists STORED files only, sizes as numbers, through the agency', async () => {
    const a = await pending()
    await pending()
    await claimUpload('A', a.id)
    ROWS[0].transcriptStatus = 'DONE'
    ROWS[0].transcriptDriveFileId = 't1'
    await finishUpload('A', a.id, { driveFileId: 'd1', driveUrl: 'https://drive.google.com/file/d/d1/view' })
    const list = await listClientFiles('A', 'cA1')
    expect(list).toEqual([
      expect.objectContaining({ id: a.id, name: 'call.mp3', kind: 'RECORDING', sizeBytes: 10, transcript: 'done', driveUrl: 'https://drive.google.com/file/d/d1/view', transcriptUrl: 'https://drive.google.com/file/d/t1/view' }),
    ])
    expect(typeof list[0].createdAt).toBe('string')
    expect(() => JSON.stringify(list)).not.toThrow()
    expect(await listClientFiles('B', 'cA1')).toEqual([])
  })
})

describe('sweepStaleUploads', () => {
  it('deletes PENDING and UPLOADING rows older than 24 hours', async () => {
    deleteMany.mockResolvedValue({ count: 3 })
    const now = new Date('2026-12-15T12:00:00Z')
    expect(await sweepStaleUploads(now)).toBe(3)
    expect(deleteMany).toHaveBeenCalledWith({
      where: { status: { in: ['PENDING', 'UPLOADING'] }, createdAt: { lt: new Date('2026-12-14T12:00:00Z') } },
    })
  })

  it('also fails transcript claims older than 6 hours, and counts them', async () => {
    deleteMany.mockResolvedValue({ count: 1 })
    rawUpdateMany.mockResolvedValueOnce({ count: 2 })
    const now = new Date('2026-12-15T12:00:00Z')
    expect(await sweepStaleUploads(now)).toBe(3)
    expect(rawUpdateMany).toHaveBeenCalledWith({
      where: { transcriptStatus: 'QUEUED', transcriptError: { startsWith: 'running:' }, updatedAt: { lt: new Date('2026-12-15T06:00:00Z') } },
      data: { transcriptStatus: 'FAILED', transcriptError: "The recording couldn't be transcribed." },
    })
  })
})
