/**
 * @jest-environment node
 */
jest.mock('@/lib/prisma', () => ({ __esModule: true, default: {} }))

const tenantCalls: { agencyId: string }[] = []
const CLIENT_ROWS: Record<string, { agencyId: string; clientDrive: string | null; project: { googleDriveFolderId: string | null } | null }> = {
  cB1: { agencyId: 'agB', clientDrive: null, project: { googleDriveFolderId: 'ROOT_B1' } },
  cB2: { agencyId: 'agB', clientDrive: 'https://drive.google.com/drive/folders/ROOT_B2_LINK_ID_0123456', project: null },
  cA1: { agencyId: 'agA', clientDrive: null, project: { googleDriveFolderId: 'ROOT_A1' } },
}
jest.mock('@/lib/tenant/db', () => ({
  tenantDb: (agencyId: string) => {
    tenantCalls.push({ agencyId })
    return {
      clientAccount: {
        findFirst: (args: { where: { id: string } }) => {
          const r = CLIENT_ROWS[args.where.id]
          return Promise.resolve(r && r.agencyId === agencyId ? { clientDrive: r.clientDrive, project: r.project } : null)
        },
      },
    }
  },
}))

type F = { id: string; name: string; mimeType: string; parents?: string[]; size?: string; trashed?: boolean; modifiedTime?: string }
const FOLDER = 'application/vnd.google-apps.folder'
// ROOT_B1 (client cB1) > F1 > doc1; ROOT_B2 (client cB2) > other1; ROOT_A1 (agency A) > a1
const TREE: F[] = [
  { id: 'ROOT_B1', name: 'B1', mimeType: FOLDER },
  { id: 'F1', name: 'Reports', mimeType: FOLDER, parents: ['ROOT_B1'] },
  { id: 'doc1', name: 'Notes', mimeType: 'application/vnd.google-apps.document', parents: ['F1'] },
  { id: 'sheet1', name: 'Data', mimeType: 'application/vnd.google-apps.spreadsheet', parents: ['ROOT_B1'] },
  { id: 'txt1', name: 'a.txt', mimeType: 'text/plain', parents: ['ROOT_B1'], size: '5' },
  { id: 'pdf1', name: 'a.pdf', mimeType: 'application/pdf', parents: ['ROOT_B1'], size: '4' },
  { id: 'big', name: 'big.pdf', mimeType: 'application/pdf', parents: ['ROOT_B1'], size: String(26 * 1024 * 1024) },
  { id: 'short1', name: 'Link', mimeType: 'application/vnd.google-apps.shortcut', parents: ['ROOT_B1'] },
  { id: 'form1', name: 'Form', mimeType: 'application/vnd.google-apps.form', parents: ['ROOT_B1'] },
  { id: 'trashed1', name: 't.txt', mimeType: 'text/plain', parents: ['ROOT_B1'], size: '1', trashed: true },
  { id: 'ROOT_B2', name: 'B2', mimeType: FOLDER },
  { id: 'other1', name: 'other.txt', mimeType: 'text/plain', parents: ['ROOT_B2'], size: '3' },
  { id: 'ROOT_A1', name: 'A1', mimeType: FOLDER },
  { id: 'a1', name: 'a1.txt', mimeType: 'text/plain', parents: ['ROOT_A1'], size: '3' },
  { id: 'orphan', name: 'o.txt', mimeType: 'text/plain', size: '3' },
]
// a chain 14 levels deep under ROOT_B1
for (let i = 1; i <= 14; i++) TREE.push({ id: `d${i}`, name: `d${i}`, mimeType: FOLDER, parents: [i === 1 ? 'ROOT_B1' : `d${i - 1}`] })
TREE.push({ id: 'deepfile', name: 'deep.txt', mimeType: 'text/plain', parents: ['d14'], size: '1' })
TREE.push({ id: 'okdepth', name: 'ok.txt', mimeType: 'text/plain', parents: ['d10'], size: '2' })

const mediaCalls: string[] = []
const exportCalls: { fileId: string; mimeType: string }[] = []
const listCalls: unknown[] = []
const notFound = () => Object.assign(new Error('File not found'), { code: 404 })
const fakeDrive = {
  files: {
    get: jest.fn(async (p: { fileId: string; alt?: string }) => {
      const f = TREE.find((x) => x.id === p.fileId)
      if (!f) throw notFound()
      if (p.alt === 'media') {
        mediaCalls.push(p.fileId)
        return { data: Buffer.from(p.fileId === 'txt1' ? 'héllo' : '%PDF') }
      }
      return { data: f }
    }),
    list: jest.fn(async (p: unknown) => {
      listCalls.push(p)
      return { data: { files: TREE.filter((f) => f.parents?.[0] === 'F1'), nextPageToken: 'next' } }
    }),
    export: jest.fn(async (p: { fileId: string; mimeType: string }) => {
      exportCalls.push(p)
      if (p.mimeType === 'text/csv') return { data: Buffer.from('a,b\n1,2\n') }
      if (p.mimeType === 'text/plain') return { data: Buffer.from('Doc text') }
      return { data: new Uint8Array([80, 75]).buffer }
    }),
  },
}
const agencyDrive = jest.fn((agencyId: string) => Promise.resolve({ account: 'agency', drive: fakeDrive, agencyId }))
jest.mock('@/lib/platform/client-drive', () => ({
  ...jest.requireActual('@/lib/platform/client-drive'),
  agencyDrive: (a: string) => agencyDrive(a),
}))
const assertOutboundAllowed = jest.fn()
const outboundAllowed = jest.fn()
jest.mock('@/lib/platform/outbound', () => ({
  assertOutboundAllowed: (...a: unknown[]) => assertOutboundAllowed(...a),
  outboundAllowed: (...a: unknown[]) => outboundAllowed(...a),
}))

import {
  DriveIsFolderError,
  DriveOutsideRootError,
  DriveTooLargeError,
  DriveUnreadableTypeError,
  clientDriveRootFor,
  listClientDriveFolder,
  readClientDriveFile,
} from '../client-drive-read'

const OPTS = { sheetFormat: 'csv' as const }

beforeEach(() => {
  tenantCalls.length = 0
  mediaCalls.length = 0
  exportCalls.length = 0
  listCalls.length = 0
  agencyDrive.mockClear()
})

describe('clientDriveRootFor', () => {
  it('reads the root through tenantDb(agencyId)', async () => {
    expect(await clientDriveRootFor('agB', 'cB1')).toBe('ROOT_B1')
    expect(tenantCalls[0].agencyId).toBe('agB')
  })
  it('falls back to the client Drive link', async () => {
    expect(await clientDriveRootFor('agB', 'cB2')).toBe('ROOT_B2_LINK_ID_0123456')
  })
  it("gives null for another agency's client", async () => {
    expect(await clientDriveRootFor('agB', 'cA1')).toBeNull()
  })
})

describe('listClientDriveFolder', () => {
  it('lists a subfolder of the root', async () => {
    const r = await listClientDriveFolder('agB', 'ROOT_B1', 'F1', { pageSize: 50 })
    expect(r.entries.map((e) => e.id)).toEqual(['doc1'])
    expect(r.nextPageToken).toBe('next')
  })
  it('lists the root itself', async () => {
    await expect(listClientDriveFolder('agB', 'ROOT_B1', 'ROOT_B1', { pageSize: 10 })).resolves.toBeDefined()
  })
  it("refuses another client's folder and a file id, with no list call", async () => {
    await expect(listClientDriveFolder('agB', 'ROOT_B1', 'ROOT_B2', { pageSize: 50 })).rejects.toBeInstanceOf(DriveOutsideRootError)
    await expect(listClientDriveFolder('agB', 'ROOT_B1', 'txt1', { pageSize: 50 })).rejects.toBeInstanceOf(DriveOutsideRootError)
    expect(listCalls).toHaveLength(0)
  })
})

describe('readClientDriveFile', () => {
  it("refuses a file under another client's folder on the same login", async () => {
    await expect(readClientDriveFile('agB', 'ROOT_B1', 'other1', OPTS)).rejects.toBeInstanceOf(DriveOutsideRootError)
    expect(mediaCalls).toHaveLength(0)
  })

  it("refuses another agency's file with the same error, with two clients and two agencies", async () => {
    // Agency B's login can reach agency A's file in this fake, so only the root check stops it.
    await expect(readClientDriveFile('agB', 'ROOT_B1', 'a1', OPTS)).rejects.toBeInstanceOf(DriveOutsideRootError)
    await expect(readClientDriveFile('agB', 'ROOT_B2', 'a1', OPTS)).rejects.toBeInstanceOf(DriveOutsideRootError)
    await expect(readClientDriveFile('agA', 'ROOT_A1', 'other1', OPTS)).rejects.toBeInstanceOf(DriveOutsideRootError)
    await expect(readClientDriveFile('agA', 'ROOT_A1', 'a1', OPTS)).resolves.toMatchObject({ name: 'a1.txt' })
    expect(agencyDrive.mock.calls.map((c) => c[0])).toEqual(['agB', 'agB', 'agA', 'agA'])
  })

  it('refuses trashed, missing (404), parentless and too-deep files the same way', async () => {
    for (const id of ['trashed1', 'nope', 'orphan', 'deepfile', 'ROOT_B2']) {
      await expect(readClientDriveFile('agB', 'ROOT_B1', id, OPTS)).rejects.toBeInstanceOf(DriveOutsideRootError)
    }
    await expect(readClientDriveFile('agB', 'ROOT_B1', 'okdepth', OPTS)).resolves.toMatchObject({ name: 'ok.txt' })
  })

  it('says folder for a folder inside the root, outside for one that is not', async () => {
    await expect(readClientDriveFile('agB', 'ROOT_B1', 'F1', OPTS)).rejects.toBeInstanceOf(DriveIsFolderError)
    await expect(readClientDriveFile('agB', 'ROOT_B1', 'ROOT_B2', OPTS)).rejects.toBeInstanceOf(DriveOutsideRootError)
  })

  it('exports a Google Doc as text', async () => {
    expect(await readClientDriveFile('agB', 'ROOT_B1', 'doc1', OPTS)).toMatchObject({ mimeType: 'text/plain', text: 'Doc text', bytes: null })
  })

  it('exports a Google Sheet as CSV and as xlsx bytes', async () => {
    expect(await readClientDriveFile('agB', 'ROOT_B1', 'sheet1', OPTS)).toMatchObject({ mimeType: 'text/csv', text: 'a,b\n1,2\n', bytes: null })
    expect((await readClientDriveFile('agB', 'ROOT_B1', 'sheet1', { sheetFormat: 'xlsx' })).bytes).toBeInstanceOf(Buffer)
  })

  it('reads a text file as UTF-8 text and a PDF as bytes', async () => {
    expect(await readClientDriveFile('agB', 'ROOT_B1', 'txt1', OPTS)).toMatchObject({ text: 'héllo', bytes: null })
    const pdf = await readClientDriveFile('agB', 'ROOT_B1', 'pdf1', OPTS)
    expect(pdf.text).toBeNull()
    expect(pdf.bytes?.toString()).toBe('%PDF')
  })

  it('refuses a file over 25 MB before downloading', async () => {
    await expect(readClientDriveFile('agB', 'ROOT_B1', 'big', OPTS)).rejects.toBeInstanceOf(DriveTooLargeError)
    expect(mediaCalls).toHaveLength(0)
  })

  it("refuses shortcuts and forms with a type error, never alt=media", async () => {
    await expect(readClientDriveFile('agB', 'ROOT_B1', 'short1', OPTS)).rejects.toBeInstanceOf(DriveUnreadableTypeError)
    await expect(readClientDriveFile('agB', 'ROOT_B1', 'form1', OPTS)).rejects.toBeInstanceOf(DriveUnreadableTypeError)
    expect(mediaCalls).toHaveLength(0)
    expect(exportCalls).toHaveLength(0)
  })

  it('refuses a shortcut that sits outside the root as outside, not as a type error', async () => {
    TREE.push({ id: 'short_out', name: 'L', mimeType: 'application/vnd.google-apps.shortcut', parents: ['ROOT_B2'] })
    await expect(readClientDriveFile('agB', 'ROOT_B1', 'short_out', OPTS)).rejects.toBeInstanceOf(DriveOutsideRootError)
  })

  it('never calls the outbound guard', async () => {
    await readClientDriveFile('agB', 'ROOT_B1', 'txt1', OPTS)
    await listClientDriveFolder('agB', 'ROOT_B1', 'F1', { pageSize: 5 })
    expect(assertOutboundAllowed).not.toHaveBeenCalled()
    expect(outboundAllowed).not.toHaveBeenCalled()
  })
})
